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
  const SWITCH_WINDOW_MS = (24 * 60 + 5) * 60 * 1000;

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
    return mode === "chat" ? "chat" : "build";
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

  /* Reads the worker/license quota reply in any of its field spellings. */
  function pick(obj, names) {
    for (let i = 0; i < names.length; i += 1) {
      const v = obj && obj[names[i]];
      if (v !== undefined && v !== null && v !== "") return v;
    }
    return undefined;
  }
  function normalizeQuota(data) {
    const src = data && typeof data === "object" ? Object.assign({}, data, data.data || {}, data.license || {}, data.quota && typeof data.quota === "object" ? data.quota : {}) : {};
    const limitRaw = pick(src, ["daily_switch_limit", "switch_limit", "daily_limit", "limit", "max_switches", "quota", "switches_per_day"]);
    const remainingRaw = pick(src, ["remaining_switches", "switches_remaining", "remaining", "available", "switches_available"]);
    /* Happy Little represents an explicitly unlimited license with SQL null,
     * which must remain distinct from an absent/unreadable quota field. */
    const unlimited = src.unlimited === true || limitRaw === -1 || limitRaw === "unlimited" ||
      (Object.prototype.hasOwnProperty.call(src, "daily_switch_limit") && src.daily_switch_limit === null);
    const limit = unlimited ? null : (Number.isFinite(Number(limitRaw)) ? Number(limitRaw) : null);
    const remaining = unlimited ? null : (Number.isFinite(Number(remainingRaw)) ? Number(remainingRaw) : null);
    let resets = pick(src, ["active_switches", "switch_resets", "resets", "used_switches"]);
    if (!resets && Array.isArray(src.switch_logs)) {
      /* Admin info includes historical logs; only the rolling window matters. */
      resets = src.switch_logs.filter(function (r) { return r && Date.parse(r.switched_at) + SWITCH_WINDOW_MS > Date.now(); });
    }
    resets = Array.isArray(resets) ? resets.map(function (r) {
      const usedAt = r && typeof r === "object" ? pick(r, ["switched_at", "used_at", "created_at"]) : undefined;
      const v = r && typeof r === "object" ? pick(r, ["resets_at", "available_at", "expires_at", "reset_at"]) || (usedAt ? new Date(usedAt).getTime() + SWITCH_WINDOW_MS : undefined) : r;
      const t = typeof v === "number" ? (v < 1e12 ? v * 1000 : v) : Date.parse(v);
      return Number.isFinite(t) ? t : null;
    }).filter(Boolean).sort(function (a, b) { return a - b; }) : [];
    const nextRaw = pick(src, ["next_switch_available_at", "next_reset_at", "next_available_at", "nextResetAt"]);
    let next = typeof nextRaw === "number" ? nextRaw : Date.parse(nextRaw);
    if (!Number.isFinite(next)) next = resets.length ? resets[0] : null;
    const hasQuota = unlimited || (Number.isInteger(limit) && limit >= 0 && Number.isInteger(remaining) && remaining >= 0 && remaining <= limit);
    return { valid: hasQuota && src.valid !== false && src.ok !== false, unlimited: unlimited, limit: limit, remaining: remaining, nextResetAt: next, resets: resets };
  }

  function quotaAt(quota, now) {
    const q = Object.assign({}, quota);
    const times = q.resets && q.resets.length ? q.resets : (q.nextResetAt ? [q.nextResetAt] : []);
    const released = times.filter(function (t) { return t <= now; }).length;
    q.resets = times.filter(function (t) { return t > now; });
    q.nextResetAt = q.resets[0] || null;
    if (q.remaining !== null && q.limit !== null) q.remaining = Math.min(q.limit, q.remaining + released);
    return q;
  }

  function formatCountdown(at, now) {
    const seconds = Math.max(0, Math.ceil((at - now) / 1000));
    if (!seconds) return "Ready now";
    return Math.floor(seconds / 3600) + "h " + Math.floor(seconds % 3600 / 60) + "m " + seconds % 60 + "s";
  }

  function formatResetTime(ms, now) {
    if (!Number.isFinite(ms)) return "";
    const d = new Date(ms);
    const n = new Date(typeof now === "number" ? now : Date.now());
    const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const tomorrow = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1);
    if (d.toDateString() === n.toDateString()) return time + " today";
    if (d.toDateString() === tomorrow.toDateString()) return time + " tomorrow";
    return time + " on " + d.toLocaleDateString();
  }

  return Object.freeze({
    SWITCH_WINDOW_MS,
    normalizeQuota,
    quotaAt,
    formatCountdown,
    formatResetTime,
    DEFAULT_MODE: "build",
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
