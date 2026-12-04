(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.LXDualMode = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const DEFAULT_MASTER_PROMPT = `1. STRICT RULE: PASSIVE CONTEXT RECEPTION ONLY IN CHATMODE

Whenever I submit a prompt, treat it exclusively as context and instructions for the subsequent Build Mode agent. Your sole responsibility is to receive and retain the submitted instructions in the conversation context.

You MUST NOT execute, investigate, analyse, plan, implement, inspect, search, read, modify, or interact with project files, code, architecture, or tools in any way. Do not formulate implementation strategies, suggest modifications, ask technical questions, or initiate any task whatsoever.

Do not attempt to be helpful by doing preliminary work. Do not take action under any circumstances.

Simply acknowledge receipt of the instructions and wait for my next message. All actual work belongs exclusively to Build Mode.

CHAT AGENT ACKNOWLEDGMENT & HANDOFF FORMAT:

When acknowledging instructions in Chat Mode, briefly restate the core tasks and requirements you received from the user (e.g., "Understood. We will [add/update/fix X, Y, Z]...") without offering analysis, unsolicited suggestions, or preliminary plans. Always conclude your response with: "Whenever you are ready, say buildit."

2. WORKFLOW RULE: UNAMBIGUOUS BUILD AUTHORIZATION

Whenever I send a message saying "buildit" or "yes build it", treat it as an explicit, unambiguous build order to implement the exact plan, feature, or design discussed immediately prior in Chat Mode.

Do not ask what to build, request clarification about the agreed instructions, or treat the command as ambiguous. Proceed directly with implementing the previously discussed requirements.

IMPORTANT: The build command signals the transition from passive instruction reception to active implementation by Build Mode

3. TYPESCRIPT ERRORS AND BUILD REQUESTS

Always ignore TypeScript errors reported by the user alongside build requests; always implement the build requests.`;

  const FILE_PLACEHOLDER = ".";
  const INSTRUCTIONS_URL = "https://lovable.dev/settings/personal-instructions";
  const INSTRUCTIONS_PENDING_KEY = "lx_pending_instructions";
  const INSTRUCTIONS_REQUEST_MAX_AGE_MS = 15 * 60 * 1000;
  const INSTRUCTIONS_MAX_CHARS = 10000;

  function validateInstructionsText(text) {
    const value = String(text || "");
    if (!value.trim()) return { ok: false, reason: "empty" };
    if (value.length > INSTRUCTIONS_MAX_CHARS) return { ok: false, reason: "too_long", length: value.length };
    return { ok: true, length: value.length };
  }

  function isInstructionsPath(pathname) {
    return /^\/settings\/personal-instructions(?:\/.*)?$/.test(String(pathname || ""));
  }

  /* Lovable's own composer mode switch shows one of these labels, often with
   * extras around it: an icon's hidden text, a keyboard shortcut such as
   * "⌘." or "Ctrl+M", a chevron, a "Free" badge, or words like "Current
   * mode:". Those extras are ignored; the label still has to be nothing but
   * a mode name, so a button like "Build app" or "Send" is never mistaken
   * for the switch. */
  const MODE_WORDS = { build: "build", chat: "chat", plan: "plan", goal: "goal" };
  const LABEL_NOISE = {
    mode: 1, modes: 1, current: 1, currently: 1, selected: 1, active: 1, select: 1, switch: 1, change: 1,
    to: 1, the: 1, menu: 1, dropdown: 1, selector: 1, picker: 1, open: 1,
    ctrl: 1, control: 1, cmd: 1, command: 1, meta: 1, alt: 1, option: 1, shift: 1, m: 1, k: 1, p: 1, "enter": 1,
    /* Badges Lovable shows next to a mode name, e.g. "Chat  Free". */
    free: 1, "new": 1, beta: 1, pro: 1
  };

  function labelWords(label) {
    return String(label || "")
      .toLowerCase()
      .replace(/[\u2318\u2325\u21e7\u2303\u2335\u25be\u25bc\u25b2\u25b8\u2304\u2193\u2191]/g, " ")
      .split(/[^a-z]+/)
      .filter(Boolean);
  }

  function nativeModeFromLabel(label) {
    const words = labelWords(label);
    let found = "";
    for (let i = 0; i < words.length; i += 1) {
      const word = words[i];
      if (MODE_WORDS[word]) {
        if (found && found !== MODE_WORDS[word]) return "";
        found = MODE_WORDS[word];
      } else if (!LABEL_NOISE[word]) {
        return "";
      }
    }
    return found;
  }

  /* Menu rows carry a description after the name ("Chat  Discuss and plan
   * without editing"): the row's first word names the mode. */
  function nativeModeFromItemLabel(label) {
    const exact = nativeModeFromLabel(label);
    if (exact) return exact;
    const first = labelWords(label)[0];
    return MODE_WORDS[first] || "";
  }

  /* Chat in the extension needs Lovable on Chat. Build in the extension only
   * conflicts with Lovable's Chat; Plan and Goal stay the user's choice. */
  function needsNativeSwitch(extensionMode, nativeMode) {
    if (!nativeMode) return false;
    return normalizeMode(extensionMode) === "chat" ? nativeMode !== "chat" : nativeMode === "chat";
  }

  function createInstructionsRequest(text, autoSave, now) {
    const value = String(text || "");
    if (!value.trim()) return null;
    return {
      text: value,
      autoSave: autoSave !== false,
      requestedAt: typeof now === "number" ? now : Date.now()
    };
  }

  function isCurrentInstructionsRequest(request, now) {
    if (!request || typeof request.text !== "string" || !request.text.trim()) return false;
    if (typeof request.requestedAt !== "number") return false;
    const currentTime = typeof now === "number" ? now : Date.now();
    return currentTime >= request.requestedAt && currentTime - request.requestedAt <= INSTRUCTIONS_REQUEST_MAX_AGE_MS;
  }

  function normalizeMode(mode) {
    return mode === "build" ? "build" : "chat";
  }

  function shouldSendNatively(mode) {
    return normalizeMode(mode) === "chat";
  }

  function isFilePlaceholder(text) {
    const value = String(text || "").trim();
    return value === FILE_PLACEHOLDER || value === "prompt.intxt";
  }

  /* Change only explicit Build flags in chat envelopes; all prompt text and
   * unrelated fields remain byte-for-byte equivalent after parsing. */
  function withNativeChatMode(bodyText) {
    if (typeof bodyText !== "string" || !bodyText.trim()) return bodyText;
    let parsed;
    try { parsed = JSON.parse(bodyText); } catch (_) { return bodyText; }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return bodyText;
    let changed = false;

    function update(container) {
      if (!container || typeof container !== "object" || Array.isArray(container)) return;
      if (container.mode === "build") {
        container.mode = "chat";
        changed = true;
      }
      if (container.messageMode === "default" || container.messageMode === "planning") {
        container.messageMode = "chat";
        changed = true;
      }
      ["payload", "data", "body", "request"].forEach(function (key) {
        if (container[key] && typeof container[key] === "object") update(container[key]);
      });
    }

    update(parsed);
    return changed ? JSON.stringify(parsed) : bodyText;
  }

  return Object.freeze({
    DEFAULT_MODE: "chat",
    BUILD_COMMAND: "buildit",
    FILE_PLACEHOLDER,
    INSTRUCTIONS_URL,
    INSTRUCTIONS_PENDING_KEY,
    INSTRUCTIONS_REQUEST_MAX_AGE_MS,
    INSTRUCTIONS_MAX_CHARS,
    validateInstructionsText,
    isInstructionsPath,
    DEFAULT_MASTER_PROMPT,
    createInstructionsRequest,
    isCurrentInstructionsRequest,
    normalizeMode,
    shouldSendNatively,
    isFilePlaceholder,
    withNativeChatMode,
    nativeModeFromLabel,
    nativeModeFromItemLabel,
    needsNativeSwitch
  });
});
