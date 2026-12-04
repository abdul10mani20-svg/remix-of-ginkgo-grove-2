/**
 * LovableXPro — Prompt-to-File Engine v6.38.31 (MAIN World)
 * Single authoritative send pipeline (LastZone-style):
 *  1. cache the real prompt in sessionStorage and attach it as prompt.txt
 *  2. replace the composer text with a Lexical-safe edit (works for long,
 *     multi-paragraph and mobile-keyboard text) and verify it took
 *  3. let React/Lexical settle (450 + 100 ms) before pressing Send
 *  4. press the Send button that belongs to this composer only
 * patchedFetch (zokys-pool-fetch-patch.js) then routes the request to Eklas.
 */
(() => {
  "use strict";
  /* Single authoritative send pipeline: never install twice (re-injection after a switch). */
  if (window.__lovablexproPromptFileEngine__) return;
  window.__lovablexproPromptFileEngine__ = true;
  const PLACEHOLDER = ".";
  /* Composer text set by the extension's own sender, which already attached the task file. */
  const PREPACKAGED = "prompt.intxt";
  const SETTLE_MS = 450;
  const PRE_CLICK_MS = 100;
  let isConverting = false;

  const WRAPPER_RE = /for the code present,?\s+I get the error below/i;
  /* Our placeholder, the panel's prepackaged text, or Lovable's error template
   * wrapped around either: never turn these into a new prompt file. */
  function isOwnText(text) {
    const t = String(text || "").trim();
    if (!t) return false;
    if (t === PLACEHOLDER || t === PREPACKAGED) return true;
    if (WRAPPER_RE.test(t) || (/please think step-by-step/i.test(t) && /error\s+TS\d+/i.test(t))) {
      const m = t.match(/error\s+TS\d+\s*:\s*([\s\S]*)$/i);
      const inner = (m ? m[1] : "").replace(/```\s*$/, "").trim();
      return !inner || inner === PLACEHOLDER || inner === PREPACKAGED || inner.indexOf("Carry out what is required in the file.") !== -1;
    }
    return false;
  }
  /* Strip Lovable's error template so only the user's own words are cached. */
  function unwrapTemplate(text) {
    const t = String(text || "").trim();
    if (!WRAPPER_RE.test(t)) return t;
    const m = t.match(/error\s+TS\d+\s*:\s*([\s\S]*)$/i);
    return (m ? m[1] : "").replace(/```\s*$/, "").trim();
  }
  /* True while the engine itself presses Send: its own click must reach Lovable. */
  let ownSend = false;

  /* After Send, empty the composer if it still shows our placeholder so it can
   * never be re-sent later inside Lovable's error template. */
  function clearComposerLater(editor) {
    setTimeout(() => {
      try {
        const live = getChatEditor() || editor;
        if (!live || getPromptText(live) !== PLACEHOLDER) return;
        if (live.tagName === "TEXTAREA" || live.tagName === "INPUT") { setEditorPlaceholder(live, ""); return; }
        live.focus();
        selectAll(live);
        let ok = false;
        try { ok = document.execCommand("delete", false); } catch (_) {}
        if (!ok || getPromptText(live)) {
          selectAll(live);
          live.dispatchEvent(new InputEvent("beforeinput", { inputType: "deleteContentBackward", bubbles: true, cancelable: true }));
        }
      } catch (_) {}
    }, 350);
  }

  function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

  function isVisible(el) {
    return !!el && !!(el.offsetWidth || el.offsetHeight || (el.getClientRects && el.getClientRects().length));
  }

  /* Mobile layouts can keep a hidden desktop composer in the DOM: pick the visible one. */
  function getChatEditor() {
    const selectors = [
      "[contenteditable='true'][data-lexical-editor='true']",
      "[contenteditable='true'][data-lexical-editor]",
      "[contenteditable='true'][role='textbox']",
      "textarea[placeholder*='Ask' i]",
      "textarea[placeholder*='How can' i]",
      "div[contenteditable='true']"
    ];
    let fallback = null;
    for (const sel of selectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (el.closest && (el.closest("#zokys-vx-root") || el.closest("#trivis-vx-root"))) continue;
        if (isVisible(el)) return el;
        if (!fallback) fallback = el;
      }
    }
    return fallback;
  }

  function getPromptText(editor) {
    if (!editor) return "";
    if (editor.tagName === "TEXTAREA" || editor.tagName === "INPUT") return (editor.value || "").trim();
    return (editor.innerText || editor.textContent || "").trim();
  }

  function selectAll(editor) {
    try {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(editor);
      selection.removeAllRanges();
      selection.addRange(range);
    } catch (_) {}
  }

  /* Replace composer content in a way Lexical understands. Returns true when verified. */
  function setEditorPlaceholder(editor, placeholder) {
    if (!editor) return false;
    if (editor.tagName === "TEXTAREA" || editor.tagName === "INPUT") {
      const proto = editor.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(editor, placeholder); else editor.value = placeholder;
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      editor.dispatchEvent(new Event("change", { bubbles: true }));
      return getPromptText(editor) === placeholder;
    }
    editor.focus();

    /* Attempt 1: native editing command over the whole selection. */
    selectAll(editor);
    let ok = false;
    try { ok = document.execCommand("insertText", false, placeholder); } catch (_) { ok = false; }
    if (ok && getPromptText(editor) === placeholder) return true;

    /* Attempt 2: Lexical's own input pipeline — delete, then insert via beforeinput. */
    selectAll(editor);
    try {
      editor.dispatchEvent(new InputEvent("beforeinput", { inputType: "deleteContentBackward", bubbles: true, cancelable: true }));
      editor.dispatchEvent(new InputEvent("input", { inputType: "deleteContentBackward", bubbles: true }));
    } catch (_) {}
    try {
      editor.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: placeholder, bubbles: true, cancelable: true }));
      editor.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: placeholder, bubbles: true }));
    } catch (_) {}
    if (getPromptText(editor) === placeholder) return true;

    /* Attempt 3: a paste, which Lexical always reconciles from clipboardData. */
    selectAll(editor);
    try {
      const dt = new DataTransfer();
      dt.setData("text/plain", placeholder);
      editor.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    } catch (_) {}
    if (getPromptText(editor) === placeholder) return true;

    /* Never write textContent directly: it desynchronises Lexical's state. The
     * network layer still sends the real prompt even if the text did not change. */
    return false;
  }

  function findFileInput(editor) {
    const root = (editor && (editor.closest("form") || editor.parentElement?.parentElement?.parentElement)) || document;
    const scoped = [...root.querySelectorAll("input[type='file']")].find(i => !i.disabled);
    return scoped || [...document.querySelectorAll("input[type='file']")].find(i => !i.disabled) || null;
  }

  async function ensureFileInput(editor) {
    let fileInput = findFileInput(editor);
    if (fileInput) return fileInput;
    const attachBtn = Array.from(document.querySelectorAll("button, [role='button']")).find(el => {
      const a = (el.getAttribute("aria-label") || "").toLowerCase();
      const t = (el.textContent || "").toLowerCase();
      return a.includes("attach") || a.includes("upload") || a.includes("file") || t.includes("attach");
    });
    if (attachBtn) { attachBtn.click(); await sleep(350); fileInput = findFileInput(editor); }
    return fileInput;
  }

  function attachPromptFile(fileInput, promptText) {
    const file = new File([promptText + "\n"], "prompt.txt", { type: "text/plain", lastModified: Date.now() });
    const dt = new DataTransfer();
    dt.items.add(file);
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "files")?.set;
    if (setter) setter.call(fileInput, dt.files); else fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event("input", { bubbles: true }));
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function isSendLike(btn) {
    const label = [btn.getAttribute("aria-label"), btn.getAttribute("title"), btn.getAttribute("data-testid"), btn.id]
      .filter(Boolean).join(" ").toLowerCase();
    const txt = (btn.textContent || "").trim().toLowerCase();
    if (/fix|try to fix|error/.test(label + " " + txt)) return false;
    return /send|submit|chatinput-send-message-button/.test(label) || txt === "send" ||
      !!btn.querySelector("svg.lucide-arrow-up, svg.lucide-send");
  }

  /* The Send button that belongs to this composer: walk up from the editor (LastZone-style). */
  function getSendButton(editor) {
    let node = editor || getChatEditor();
    for (let depth = 0; node && depth < 8; depth++, node = node.parentElement) {
      const found = [...(node.querySelectorAll?.("button, [role='button']") || [])].find(b => isSendLike(b) && isVisible(b));
      if (found) return found;
    }
    return null;
  }

  function isEnabled(btn) {
    return !!btn && !btn.disabled && btn.getAttribute("aria-disabled") !== "true";
  }

  /* Wait until the send button is enabled (attachment finished uploading). */
  async function waitForSendReady(editor, maxMs) {
    const until = Date.now() + maxMs;
    let btn = getSendButton(editor);
    while (Date.now() < until) {
      btn = getSendButton(editor);
      if (isEnabled(btn)) return btn;
      await sleep(100);
    }
    return btn;
  }

  async function convertPromptToFileAndSend() {
    if (isConverting || window.__lxpSendInProgress) return;
    const editor = getChatEditor();
    if (!editor) return;
    const originalPrompt = unwrapTemplate(getPromptText(editor));
    if (!originalPrompt || isOwnText(originalPrompt)) return;
    isConverting = true;
    /* Shared lock: one prompt in flight at a time; safety release. */
    window.__lxpSendInProgress = true;
    setTimeout(() => { window.__lxpSendInProgress = false; }, 10000);
    try {
      sessionStorage.setItem("__foxgen_pending_prompt_text", originalPrompt);
      sessionStorage.setItem("__foxgen_pending_prompt_at", String(Date.now()));
      const fileInput = await ensureFileInput(editor);
      if (fileInput) attachPromptFile(fileInput, originalPrompt);
      /* Let the upload start (long prompts take longer), matching LastZone's 800ms. */
      await sleep(800);
      const live = getChatEditor() || editor;
      let replaced = setEditorPlaceholder(live, PLACEHOLDER);
      /* Mandatory settle so React/Lexical flush before Send (slow phones included). */
      await sleep(SETTLE_MS);
      if (!replaced || getPromptText(live) !== PLACEHOLDER) {
        replaced = setEditorPlaceholder(live, PLACEHOLDER);
        await sleep(SETTLE_MS);
      }
      const sendBtn = await waitForSendReady(live, 6000);
      await sleep(PRE_CLICK_MS);
      ownSend = true;
      try {
        if (isEnabled(sendBtn)) {
          sendBtn.click();
        } else {
          live.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
        }
      } finally { ownSend = false; }
      clearComposerLater(live);
    } catch (e) {
      console.warn("[LovableXPro] prompt send failed:", e && e.message);
    } finally {
      setTimeout(() => { isConverting = false; window.__lxpSendInProgress = false; }, 800);
    }
  }

  document.addEventListener("keydown", (e) => {
    if (ownSend || window.__LX_ACTIVE_MODE__ === "chat") return;
    if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing) {
      const editor = getChatEditor();
      if (editor && (editor === e.target || editor.contains(e.target))) {
        const text = getPromptText(editor);
        if (text && !isOwnText(text)) { e.preventDefault(); e.stopImmediatePropagation(); if (!isConverting) convertPromptToFileAndSend(); }
      }
    }
  }, true);

  document.addEventListener("click", (e) => {
    if (ownSend || window.__LX_ACTIVE_MODE__ === "chat") return;
    const target = e.target && e.target.closest ? e.target.closest("button, [role='button']") : null;
    if (!target || !isSendLike(target)) return;
    const editor = getChatEditor();
    if (!editor) return;
    const own = getSendButton(editor);
    if (own && own !== target) return;
    const text = getPromptText(editor);
    if (text && !isOwnText(text)) { e.preventDefault(); e.stopImmediatePropagation(); if (!isConverting) convertPromptToFileAndSend(); }
  }, true);

  window.__lovablexproSetComposerText = setEditorPlaceholder;
  console.log("[LovableXPro] Prompt-to-file engine v6.38.31 loaded.");
})();
