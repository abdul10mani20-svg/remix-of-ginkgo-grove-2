/* Floating Chat/Build controls and native composer actions. */
(function () {
  "use strict";

  if (window.__lxDualModeControls__) return;
  window.__lxDualModeControls__ = true;

  /* The shared helper (dual-mode-core.js) is loaded beside this script, but
   * some phone browsers skip manifest entries that name a script "world", so
   * it can be missing. Read it lazily and fall back to a built-in copy of the
   * pieces this panel needs, so mode sync works either way. */
  const BUILT_IN_CORE = (function () {
    const MODE_WORDS = { build: "build", chat: "chat", plan: "plan", goal: "goal" };
    const LABEL_NOISE = {
      mode: 1, modes: 1, current: 1, currently: 1, selected: 1, active: 1, select: 1, switch: 1, change: 1,
      to: 1, the: 1, menu: 1, dropdown: 1, selector: 1, picker: 1, open: 1,
      ctrl: 1, control: 1, cmd: 1, command: 1, meta: 1, alt: 1, option: 1, shift: 1, m: 1, k: 1, p: 1, "enter": 1,
      free: 1, "new": 1, beta: 1, pro: 1
    };
    function labelWords(label) {
      return String(label || "").toLowerCase()
        .replace(/[\u2318\u2325\u21e7\u2303\u2335\u25be\u25bc\u25b2\u25b8\u2304\u2193\u2191]/g, " ")
        .split(/[^a-z]+/).filter(Boolean);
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
    function nativeModeFromItemLabel(label) {
      const exact = nativeModeFromLabel(label);
      if (exact) return exact;
      return MODE_WORDS[labelWords(label)[0]] || "";
    }
    function normalizeMode(mode) {
      return mode === "chat" ? "chat" : "build";
    }
    function needsNativeSwitch(extensionMode, nativeMode) {
      if (!nativeMode) return false;
      return normalizeMode(extensionMode) === "chat" ? nativeMode !== "chat" : nativeMode === "chat";
    }
    return {
      DEFAULT_MODE: "build",
      BUILD_COMMAND: "buildit",
      normalizeMode: normalizeMode,
      nativeModeFromLabel: nativeModeFromLabel,
      nativeModeFromItemLabel: nativeModeFromItemLabel,
      needsNativeSwitch: needsNativeSwitch
    };
  })();
  const core = new Proxy({}, {
    get: function (_target, name) {
      const shared = globalThis.LXDualMode;
      if (shared && shared[name] !== undefined) return shared[name];
      return BUILT_IN_CORE[name];
    }
  });
  let activeMode = "build";
  let sending = false;
  let statusTimer = 0;
  const nativeSyncTimers = [];

  function normalizeMode(mode) {
    return core ? core.normalizeMode(mode) : (mode === "chat" ? "chat" : "build");
  }

  function setStatus(message, isError) {
    const status = document.getElementById("lx-dual-status");
    if (!status) return;
    clearTimeout(statusTimer);
    status.textContent = message || "";
    status.classList.toggle("is-error", !!isError);
    status.classList.toggle("is-visible", !!message);
    if (message) {
      statusTimer = setTimeout(function () {
        status.classList.remove("is-visible");
      }, 2600);
    }
  }

  function syncModeToPage(mode) {
    try {
      window.postMessage({
        source: "LX_BRIDGE_TO_PAGE",
        type: "SET_ACTIVE_MODE",
        mode: normalizeMode(mode)
      }, "*");
    } catch (_) {}
  }

  function updateModeUI() {
    const chatBtn = document.getElementById("lx-pill-chat");
    const buildBtn = document.getElementById("lx-pill-build");
    if (!chatBtn || !buildBtn) return;
    const chatActive = activeMode === "chat";
    chatBtn.classList.toggle("is-active", chatActive);
    buildBtn.classList.toggle("is-active", !chatActive);
    chatBtn.setAttribute("aria-pressed", String(chatActive));
    buildBtn.setAttribute("aria-pressed", String(!chatActive));
    const pill = chatBtn.parentElement;
    if (pill) pill.setAttribute("data-mode", activeMode);
    updateSyncChip();
  }

  /* Small chip above the switch: does Lovable's chat box show the same mode? */
  function updateSyncChip() {
    const chip = document.getElementById("lx-sync-chip");
    const label = document.getElementById("lx-sync-text");
    if (!chip || !label) return;
    let native = "";
    try { native = readNativeMode(); } catch (_) {}
    let state = "idle";
    let text = "No chat box";
    if (native) {
      const mismatch = core && core.needsNativeSwitch ? core.needsNativeSwitch(activeMode, native) : native !== activeMode;
      state = mismatch ? "syncing" : "synced";
      text = mismatch ? "Syncing…" : "Lovable · " + native.charAt(0).toUpperCase() + native.slice(1);
    }
    if (chip.getAttribute("data-state") !== state) chip.setAttribute("data-state", state);
    if (label.textContent !== text) label.textContent = text;
  }

  function isOurUi(element) {
    return !!(element && element.closest && element.closest("#zokys-vx-root, #trivis-vx-root, #lx-mode-toast"));
  }

  function isVisible(element) {
    if (!element || isOurUi(element)) return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function inViewport(element) {
    const rect = element.getBoundingClientRect();
    const width = window.innerWidth || document.documentElement.clientWidth;
    const height = window.innerHeight || document.documentElement.clientHeight;
    return rect.right > 0 && rect.bottom > 0 && rect.left < width && rect.top < height;
  }

  function findComposer() {
    const selectors = [
      "[contenteditable='true'][data-lexical-editor='true']",
      "[contenteditable='true'][data-lexical-editor]",
      "[contenteditable='true'][role='textbox']",
      "textarea[placeholder*='Ask' i]",
      "textarea[placeholder*='Build' i]",
      "textarea[placeholder*='Message' i]",
      "form textarea",
      "div[contenteditable='true']"
    ];
    for (const selector of selectors) {
      const nodes = document.querySelectorAll(selector);
      for (const node of nodes) {
        if (isVisible(node)) return node;
      }
    }
    return null;
  }

  /* ---------- Lovable's own Chat / Build switch ----------
   * Lovable shows the current mode on one button ("Build", "Chat", "Plan",
   * "Goal"); the other choices only exist after its menu opens. On desktop
   * that menu is a pop-up at the end of <body>; on phones it can be a bottom
   * sheet whose rows are plain buttons. Lovable also switches modes with
   * Alt+P (Option+P on Mac), used when its menu cannot be opened. */
  const MODE_SYNC_BUILD = "mode-sync-5";
  const MODE_ITEM_IDS = { chat: "project-chat-mode-chat", build: "project-chat-mode-build", plan: "project-chat-mode-plan" };
  const MODE_TRIGGER_SELECTOR = [
    "[data-testid='chat-input-mode-selector']",
    "[data-testid='mobile-chat-input-mode-selector']",
    "[data-testid$='chat-input-mode-selector']",
    "#chat-input-mode-selector",
    "[data-testid='project-chat-mode-trigger']",
    "#project-chat-mode-trigger"
  ].join(", ");
  /* Anything Lovable opens on top of the page: pop-up menus, sheets, lists. */
  const LAYER_SELECTOR = [
    "[role='menu']", "[role='listbox']", "[role='dialog']", "[role='alertdialog']", "[role='radiogroup']",
    "[data-vaul-drawer]", "[vaul-drawer]", "[data-radix-popper-content-wrapper]", "[data-radix-menu-content]",
    "[data-radix-popover-content]", "[data-radix-select-content]", "[cmdk-list]"
  ].join(", ");
  const ITEM_SELECTOR = [
    "button", "a", "label", "li", "[role='menuitemradio']", "[role='menuitem']", "[role='menuitemcheckbox']",
    "[role='option']", "[role='radio']", "[role='button']", "[role='tab']", "[data-radix-collection-item]",
    "[cmdk-item]", "[data-value]", "[tabindex]"
  ].join(", ");
  const ROLE_ITEM_SELECTOR = "[role='menuitemradio'], [role='menuitem'], [role='option'], [role='radio'], [data-radix-collection-item], [cmdk-item]";
  let aligning = null;
  let lastNativeMode = "";
  let lastUserModeTouch = 0;
  let lastAlignAt = 0;
  let alignFailures = 0;
  let nativeObserver = null;
  let observedTrigger = null;
  let watchTimer = 0;
  let userPickedOther = "";
  let lastDiagnostics = null;
  let activeTrigger = null;

  /* Visible words only, one space between pieces: "Chat<span>Free</span>"
   * reads "Chat Free", not "ChatFree"; icon titles inside <svg> are skipped. */
  function textOf(element) {
    if (!element) return "";
    const parts = [];
    try {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const parent = node.parentElement;
        if (parent && parent.closest("svg, style, script")) continue;
        parts.push(node.nodeValue);
      }
    } catch (_) {
      parts.push(element.textContent || "");
    }
    return parts.join(" ").replace(/\s+/g, " ").trim();
  }

  function labelOf(element) {
    return textOf(element);
  }

  function fromLabel(label) {
    return core && core.nativeModeFromLabel ? core.nativeModeFromLabel(label) : "";
  }

  function fromItemLabel(label) {
    if (!core) return "";
    return (core.nativeModeFromItemLabel || core.nativeModeFromLabel)(label);
  }

  function nativeModeOf(element) {
    if (!element) return "";
    return fromLabel(labelOf(element)) || fromLabel(element.getAttribute("aria-label")) || fromLabel(element.getAttribute("title"));
  }

  function isMenuRow(element) {
    return !!(element.matches && element.matches("[role^='menuitem'], [role='option'], [role='radio']"));
  }

  function isModeTriggerCandidate(element) {
    return isVisible(element) && !isMenuRow(element) && !element.closest("[role='tab'], [role='tablist']") &&
      !element.closest("[role='menu'], [role='listbox'], [role='dialog'] [role='menu']") && !!nativeModeOf(element);
  }

  function looksLikeMenuButton(element) {
    return element.hasAttribute("aria-haspopup") || element.hasAttribute("aria-expanded") || !!element.querySelector("svg");
  }

  /* The button that shows Lovable's mode can carry more than its name
   * (hidden descriptions, icons, badges). Read it word by word as a fallback:
   * one mode name among its text pieces is the current mode. */
  function modeFromTextNodes(element) {
    const seen = {};
    let found = "";
    try {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const parent = node.parentElement;
        if (parent && parent.closest("svg, style, script")) continue;
        const mode = fromLabel(String(node.nodeValue || "").trim());
        if (mode) { seen[mode] = true; found = mode; }
      }
    } catch (_) {}
    return Object.keys(seen).length === 1 ? found : "";
  }

  function triggerModeOf(element) {
    if (!element) return "";
    const rendered = typeof element.innerText === "string" ? element.innerText : "";
    return nativeModeOf(element) || fromLabel(rendered) || modeFromTextNodes(element);
  }

  function textRect(node) {
    try {
      const range = document.createRange();
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      return rect && rect.width > 0 && rect.height > 0 ? rect : null;
    } catch (_) { return null; }
  }

  /* Visible on screen, also for buttons drawn with display:contents. */
  function showsOnScreen(element) {
    if (!element || isOurUi(element)) return false;
    if (isVisible(element)) return true;
    try {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) if (String(node.nodeValue || "").trim() && textRect(node)) return true;
    } catch (_) {}
    return false;
  }

  function gapBetween(a, b) {
    const dx = Math.max(0, a.left - b.right, b.left - a.right);
    const dy = Math.max(0, a.top - b.bottom, b.top - a.bottom);
    return Math.sqrt(dx * dx + dy * dy);
  }

  /* Places where the words "Chat" or "Build" are not Lovable's mode button:
   * the text being typed, open menus, tab bars ("Chat | Preview"). */
  const TEXT_SKIP = "svg, style, script, noscript, textarea, input, [contenteditable='true'], [role='menu'], [role='listbox'], [role^='menuitem'], [role='option'], [role='radio'], [role='tab'], [role='tablist'], [cmdk-list], [data-radix-menu-content], [data-radix-popper-content-wrapper], [data-vaul-drawer], [vaul-drawer]";
  const CLICKABLE = "button, [role='button'], [role='combobox'], [aria-haspopup], [aria-expanded], summary, [tabindex='0']";

  function clickableFor(node) {
    let element = node.parentElement;
    let pointerTop = null;
    for (let depth = 0; element && depth < 6 && element !== document.body; depth += 1, element = element.parentElement) {
      if (element.matches(CLICKABLE)) return element;
      let cursor = "";
      try { cursor = getComputedStyle(element).cursor; } catch (_) {}
      if (cursor === "pointer") pointerTop = element;
      else if (pointerTop) break;
    }
    return pointerTop;
  }

  function wordCount(element) {
    const text = typeof element.innerText === "string" && element.innerText.trim() ? element.innerText : textOf(element);
    return text.split(/\s+/).filter(Boolean).length;
  }

  /* Finds the mode button from the word it shows ("Chat", "Build", …), the
   * same way a person does, and picks the one nearest the chat box. Works
   * whatever tag, attributes or layout Lovable uses on phones and computers. */
  function findModeTriggerByText() {
    if (!document.body) return null;
    const composer = findComposer();
    const composerRect = composer ? composer.getBoundingClientRect() : null;
    const nearComposer = !!(composerRect && composerRect.width > 0);
    const seen = new Set();
    let best = null;
    let bestScore = Infinity;
    let node;
    let checked = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while ((node = walker.nextNode()) && checked < 6000) {
      const value = node.nodeValue;
      if (!value || value.length > 40) continue;
      const trimmed = value.trim();
      if (!trimmed || trimmed.length > 24) continue;
      checked += 1;
      if (!fromLabel(trimmed)) continue;
      const parent = node.parentElement;
      if (!parent || isOurUi(parent) || parent.closest(TEXT_SKIP)) continue;
      const rect = textRect(node);
      if (!rect) continue;
      const element = clickableFor(node);
      if (!element || seen.has(element) || isOurUi(element)) continue;
      seen.add(element);
      if (element.closest(TEXT_SKIP) || element.matches("[type='submit']")) continue;
      if (composer && (element.contains(composer) || composer.contains(element))) continue;
      if (holdsSeveralModes(element) || wordCount(element) > 8) continue;
      const popupish = element.hasAttribute("aria-haspopup") || element.hasAttribute("aria-expanded") ||
        element.matches("[role='combobox']") || !!element.querySelector("svg");
      let score;
      if (nearComposer) {
        const gap = gapBetween(rect, composerRect);
        if (gap > 280) continue;
        score = gap;
      } else {
        if (!popupish) continue;
        score = 1000;
      }
      if (!popupish) score += 150;
      if (score < bestScore) { best = element; bestScore = score; }
    }
    return best;
  }

  function findModeTriggerFresh() {
    /* Current Lovable builds expose this stable control outside the text
     * editor's immediate ancestors, and do not always add aria-haspopup. */
    /* Phones keep the next swipe screen (with its own copy of the controls)
     * just off to the side, so prefer the copy that is on screen. */
    const knownTriggers = Array.prototype.filter.call(document.querySelectorAll(MODE_TRIGGER_SELECTOR), function (trigger) {
      return isVisible(trigger) && !trigger.closest("[role='menu'], [role='listbox'], [role='dialog'] [role='menu']");
    });
    const onScreen = knownTriggers.find(inViewport);
    if (onScreen || knownTriggers[0]) return onScreen || knownTriggers[0];

    const composer = findComposer();
    let scope = composer;
    for (let depth = 0; scope && depth < 12; depth += 1, scope = scope.parentElement) {
      const buttons = scope.querySelectorAll ? Array.prototype.filter.call(scope.querySelectorAll("button, [role='button'], [role='combobox']"), isModeTriggerCandidate) : [];
      if (buttons.length) {
        return buttons.find(function (b) { return b.hasAttribute("aria-haspopup") || b.hasAttribute("aria-expanded"); }) ||
          buttons.find(looksLikeMenuButton) || buttons[0];
      }
    }
    const popupButtons = document.querySelectorAll("button[aria-haspopup], [role='button'][aria-haspopup], [role='combobox']");
    const popup = Array.prototype.find.call(popupButtons, isModeTriggerCandidate);
    if (popup) return popup;
    /* A lone "Chat ⌄" style button anywhere on the page. */
    const lone = Array.prototype.find.call(document.querySelectorAll("button, [role='button']"), function (b) {
      return isModeTriggerCandidate(b) && looksLikeMenuButton(b);
    });
    if (lone) return lone;
    /* Last resort: read the words on screen next to the chat box. */
    return findModeTriggerByText();
  }

  let cachedTrigger = null;
  function findModeTrigger() {
    if (cachedTrigger && cachedTrigger.isConnected && showsOnScreen(cachedTrigger) && triggerModeOf(cachedTrigger) &&
        !cachedTrigger.closest("[role='menu'], [role='listbox']")) {
      return cachedTrigger;
    }
    cachedTrigger = findModeTriggerFresh();
    return cachedTrigger;
  }

  function readNativeMode() {
    const trigger = findModeTrigger();
    return trigger ? triggerModeOf(trigger) : "";
  }

  function findModeTriggerQuick() {
    let fallback = null;
    for (const trigger of document.querySelectorAll(MODE_TRIGGER_SELECTOR)) {
      if (!isVisible(trigger)) continue;
      if (inViewport(trigger)) return trigger;
      fallback = fallback || trigger;
    }
    return fallback;
  }

  function firstLineOf(element) {
    const rendered = typeof element.innerText === "string" ? element.innerText : "";
    const text = rendered.trim() ? rendered : textOf(element);
    return text.trim().split(/\n/)[0].trim();
  }

  /* Which mode a menu row stands for: its test id or value, else its first
   * line ("Chat  Free" / "Ask anything" reads as chat). */
  function itemModeOf(element) {
    const ids = [element.getAttribute("data-testid"), element.id].filter(Boolean).join(" ");
    const idMatch = /(?:mode|option|item)[-_:]?(chat|build|plan)\b/i.exec(ids);
    if (idMatch) return idMatch[1].toLowerCase();
    const value = String(element.getAttribute("data-value") || element.getAttribute("value") || "").trim().toLowerCase();
    if (value === "chat" || value === "build" || value === "plan") return value;
    /* innerText runs "Chat<span>Free</span>" together as "ChatFree", so
     * also read the words one by one. */
    return fromItemLabel(firstLineOf(element)) || fromItemLabel(textOf(element)) ||
      fromLabel(element.getAttribute("aria-label")) || "";
  }

  /* A box holding several rows ("Build … Chat … Plan …") is not a row. */
  function holdsSeveralModes(element) {
    const text = typeof element.innerText === "string" && element.innerText.trim() ? element.innerText : textOf(element);
    const seen = {};
    text.split(/\n/).forEach(function (line) {
      const mode = fromItemLabel(line.trim());
      if (mode) seen[mode] = true;
    });
    return Object.keys(seen).length > 1;
  }

  function isUsableItem(element, trigger) {
    if (!isVisible(element) || element.closest("#lx-mode-toast")) return false;
    if (element.disabled || element.getAttribute("aria-disabled") === "true") return false;
    if (trigger && (element === trigger || element.contains(trigger) || trigger.contains(element))) return false;
    return true;
  }

  function openLayers(trigger, extraRoots) {
    const roots = [];
    (extraRoots || []).forEach(function (root) {
      if (root && root.isConnected && root.nodeType === 1) roots.push(root);
    });
    document.querySelectorAll(LAYER_SELECTOR).forEach(function (layer) {
      if (isVisible(layer) && !(trigger && layer.contains(trigger))) roots.push(layer);
    });
    return roots.filter(function (root) {
      return !isOurUi(root) && !(trigger && root.contains(trigger));
    });
  }

  function modeItemCandidates(trigger, extraRoots) {
    const seen = new Set();
    const list = [];
    function add(element) {
      if (seen.has(element)) return;
      seen.add(element);
      if (isUsableItem(element, trigger)) list.push(element);
    }
    openLayers(trigger, extraRoots).forEach(function (root) {
      if (root.matches && root.matches(ITEM_SELECTOR)) add(root);
      if (root.querySelectorAll) root.querySelectorAll(ITEM_SELECTOR).forEach(add);
    });
    document.querySelectorAll(ROLE_ITEM_SELECTOR).forEach(add);
    return list;
  }

  function findModeItem(mode, extraRoots) {
    const itemId = MODE_ITEM_IDS[mode];
    if (itemId) {
      /* There can be a hidden desktop copy, so choose the visible one. */
      const knownItems = document.querySelectorAll("[data-testid='" + itemId + "'], #" + itemId);
      for (const item of knownItems) {
        if (isVisible(item)) return item;
      }
    }
    if (!core) return null;
    const trigger = activeTrigger || findModeTriggerQuick() || observedTrigger;
    const matches = modeItemCandidates(trigger, extraRoots).filter(function (item) {
      return itemModeOf(item) === mode && !holdsSeveralModes(item);
    });
    if (!matches.length) return null;
    /* Prefer real menu rows, then the tightest box around the words. */
    matches.sort(function (a, b) {
      const roleA = a.matches(ROLE_ITEM_SELECTOR) ? 0 : 1;
      const roleB = b.matches(ROLE_ITEM_SELECTOR) ? 0 : 1;
      if (roleA !== roleB) return roleA - roleB;
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return ra.width * ra.height - rb.width * rb.height;
    });
    return matches[0];
  }

  function modeMenuOpen(extraRoots) {
    return !!(findModeItem("chat", extraRoots) || findModeItem("build", extraRoots));
  }

  async function waitUntil(check, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (check()) return true;
      await sleep(60);
    }
    return !!check();
  }

  /* Notes every element Lovable adds or reveals while we work, so a menu
   * or sheet is found wherever and however it is rendered. */
  function watchAdded() {
    const added = new Set();
    let observer = null;
    try {
      observer = new MutationObserver(function (records) {
        records.forEach(function (record) {
          if (record.type === "attributes") {
            if (record.target.nodeType === 1) added.add(record.target);
            return;
          }
          record.addedNodes.forEach(function (node) {
            if (node.nodeType === 1) added.add(node);
          });
        });
      });
      observer.observe(document.body || document.documentElement, {
        childList: true, subtree: true, attributes: true,
        attributeFilter: ["hidden", "data-state", "aria-hidden", "open", "style"]
      });
    } catch (_) {}
    return {
      roots: function () {
        return Array.from(added).filter(function (node) {
          return node.isConnected && !isOurUi(node) && !(node.closest && node.closest("#lx-mode-toast")) && isVisible(node);
        });
      },
      stop: function () { if (observer) observer.disconnect(); }
    };
  }

  function eventInit(target, extra) {
    let x = 0, y = 0;
    try {
      let rect = target.getBoundingClientRect();
      if (!rect.width || !rect.height) {
        const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) { const r = textRect(node); if (r) { rect = r; break; } }
      }
      x = rect.left + rect.width / 2;
      y = rect.top + rect.height / 2;
    } catch (_) {}
    return Object.assign({ bubbles: true, cancelable: true, composed: true, view: window, button: 0, clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", isPrimary: true }, extra || {});
  }

  function pointer(type, target) {
    try {
      target.dispatchEvent(new PointerEvent(type, eventInit(target, { buttons: type === "pointerdown" ? 1 : 0 })));
    } catch (_) {}
  }

  function mouse(type, target) {
    try {
      target.dispatchEvent(new MouseEvent(type, eventInit(target, { buttons: type === "mousedown" ? 1 : 0 })));
    } catch (_) {}
  }

  /* A full real-looking tap: menus act on pointer, mouse or click events. */
  function activate(target) {
    pointer("pointerover", target); mouse("mouseover", target);
    pointer("pointerdown", target); mouse("mousedown", target);
    try { target.focus && target.focus({ preventScroll: true }); } catch (_) {}
    pointer("pointerup", target); mouse("mouseup", target);
    mouse("click", target);
  }

  function key(target, init) {
    const options = Object.assign({ bubbles: true, cancelable: true, composed: true }, init);
    try { target.dispatchEvent(new KeyboardEvent("keydown", options)); } catch (_) {}
    try { target.dispatchEvent(new KeyboardEvent("keyup", options)); } catch (_) {}
  }

  function triggerSaysOpen(trigger) {
    return !!trigger && (trigger.getAttribute("aria-expanded") === "true" || trigger.getAttribute("data-state") === "open");
  }

  /* Open Lovable's menu, stopping at the first try that shows it, so a menu
   * that already opened is never tapped shut again. */
  async function openModeMenu(trigger, watcher, log) {
    if (modeMenuOpen(watcher.roots())) return true;
    const attempts = [
      ["tap", function () { activate(trigger); }],
      ["enter", function () { try { trigger.focus(); } catch (_) {} key(trigger, { key: "Enter", code: "Enter", keyCode: 13 }); }],
      ["space", function () { try { trigger.focus(); } catch (_) {} key(trigger, { key: " ", code: "Space", keyCode: 32 }); }],
      ["arrow", function () { try { trigger.focus(); } catch (_) {} key(trigger, { key: "ArrowDown", code: "ArrowDown", keyCode: 40 }); }]
    ];
    for (const attempt of attempts) {
      attempt[1]();
      const opened = await waitUntil(function () { return modeMenuOpen(watcher.roots()); }, 500);
      log.push("open:" + attempt[0] + "=" + (opened ? "menu" : (triggerSaysOpen(trigger) ? "expanded" : "nothing")));
      if (opened) return true;
      /* Something opened but its rows are still animating in: wait, don't re-tap. */
      if (triggerSaysOpen(trigger) || watcher.roots().some(function (n) { return n.matches && n.matches(LAYER_SELECTOR); })) {
        if (await waitUntil(function () { return modeMenuOpen(watcher.roots()); }, 900)) return true;
        log.push("open:layer-without-rows");
        return false;
      }
    }
    return false;
  }

  function closeModeMenu(watcher) {
    if (!modeMenuOpen(watcher ? watcher.roots() : null) && !triggerSaysOpen(findModeTrigger())) return;
    const target = document.activeElement || document.body;
    key(target, { key: "Escape", code: "Escape", keyCode: 27 });
  }

  async function pickModeItem(desired, watcher, log) {
    for (let tries = 0; tries < 3; tries += 1) {
      const item = findModeItem(desired, watcher.roots());
      if (!item) { log.push("pick:no-row"); return false; }
      if (tries === 0) item.click(); else activate(item);
      if (await waitUntil(function () { return readNativeMode() === desired; }, 1800)) {
        log.push("pick:ok");
        return true;
      }
    }
    log.push("pick:no-change");
    return false;
  }

  /* Lovable's own shortcut. It may cycle through the modes or open the menu,
   * so press until the wanted mode shows, trying each key spelling once. */
  async function switchByShortcut(desired, watcher, log) {
    const spellings = [
      { key: "p", code: "KeyP", keyCode: 80, altKey: true },
      { key: "\u03c0", code: "KeyP", keyCode: 80, altKey: true },
      { key: "P", code: "KeyP", keyCode: 80, altKey: true, shiftKey: false }
    ];
    let spelling = 0;
    for (let press = 0; press < 7 && spelling < spellings.length; press += 1) {
      const before = readNativeMode();
      const target = findComposer() || document.activeElement || document.body;
      key(target, spellings[spelling]);
      const reacted = await waitUntil(function () {
        return readNativeMode() !== before || modeMenuOpen(watcher.roots());
      }, 600);
      if (!reacted) { spelling += 1; continue; }
      if (readNativeMode() === desired) { log.push("shortcut:ok"); return true; }
      if (modeMenuOpen(watcher.roots())) {
        log.push("shortcut:menu");
        return pickModeItem(desired, watcher, log);
      }
    }
    log.push("shortcut:" + (spelling >= spellings.length ? "ignored" : "no-match"));
    return readNativeMode() === desired;
  }

  function describe(element) {
    if (!element) return null;
    return {
      tag: element.tagName.toLowerCase(),
      id: element.id || undefined,
      testid: element.getAttribute("data-testid") || undefined,
      role: element.getAttribute("role") || undefined,
      haspopup: element.getAttribute("aria-haspopup") || undefined,
      expanded: element.getAttribute("aria-expanded") || undefined,
      state: element.getAttribute("data-state") || undefined,
      aria: element.getAttribute("aria-label") || undefined,
      text: labelOf(element).slice(0, 80),
      html: String(element.outerHTML || "").slice(0, 600)
    };
  }

  function describeBrief(element) {
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return {
      tag: element.tagName.toLowerCase(),
      role: element.getAttribute("role") || undefined,
      testid: element.getAttribute("data-testid") || undefined,
      aria: element.getAttribute("aria-label") || undefined,
      haspopup: element.getAttribute("aria-haspopup") || undefined,
      text: textOf(element).slice(0, 60),
      box: [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)].join(","),
      html: String(element.outerHTML || "").slice(0, 300)
    };
  }

  /* What sits around the chat box, so a missed mode button can be found. */
  function nearbyControls() {
    const composer = findComposer();
    if (!composer) return [];
    const box = composer.getBoundingClientRect();
    const list = [];
    document.querySelectorAll("button, [role='button'], [role='combobox'], [aria-haspopup], [tabindex='0']").forEach(function (element) {
      if (list.length >= 25 || isOurUi(element) || !showsOnScreen(element)) return;
      let rect = element.getBoundingClientRect();
      if (rect.width && rect.height && gapBetween(rect, box) > 320) return;
      list.push(describeBrief(element));
    });
    return list;
  }

  function modeWordsOnScreen() {
    const list = [];
    if (!document.body) return list;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode()) && list.length < 12) {
      const text = String(node.nodeValue || "").trim();
      if (!text || text.length > 40 || !/\b(chat|build|plan|goal)\b/i.test(text)) continue;
      const parent = node.parentElement;
      if (!parent || isOurUi(parent) || parent.closest("script, style, svg")) continue;
      const rect = textRect(node);
      if (!rect) continue;
      const chain = [];
      for (let el = parent, d = 0; el && el !== document.body && d < 5; el = el.parentElement, d += 1) {
        chain.push(el.tagName.toLowerCase() + (el.getAttribute("role") ? "[" + el.getAttribute("role") + "]" : "") +
          (el.getAttribute("data-testid") ? "#" + el.getAttribute("data-testid") : ""));
      }
      list.push({ text: text, at: Math.round(rect.left) + "," + Math.round(rect.top), path: chain.join(" < ") });
    }
    return list;
  }

  function recordDiagnostics(desired, before, trigger, watcher, log) {
    const roots = watcher.roots().filter(function (n) { return n.matches && n.matches(LAYER_SELECTOR); });
    const layers = roots.length ? roots : openLayers(trigger, null);
    let version = "";
    try { version = chrome.runtime.getManifest().version; } catch (_) {}
    lastDiagnostics = {
      build: MODE_SYNC_BUILD,
      version: version,
      at: new Date().toISOString(),
      page: location.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, "<project>"),
      screen: window.innerWidth + "x" + window.innerHeight,
      browser: navigator.userAgent,
      helperLoaded: !!globalThis.LXDualMode,
      bridgeLoaded: !!window.__lxDualModeBridge__,
      wanted: desired,
      lovableBefore: before || "unknown",
      lovableAfter: readNativeMode() || "unknown",
      chatBoxFound: !!findComposer(),
      chatBox: findComposer() ? { tag: findComposer().tagName.toLowerCase() } : null,
      nearChatBox: trigger ? undefined : nearbyControls(),
      modeWordsOnScreen: trigger ? undefined : modeWordsOnScreen(),
      steps: log.slice(0, 30),
      modeButton: describe(trigger),
      openedLayers: layers.slice(0, 3).map(function (layer) { return String(layer.outerHTML || "").slice(0, 1500); }),
      rows: modeItemCandidates(trigger, watcher.roots()).slice(0, 20).map(function (item) {
        return { tag: item.tagName.toLowerCase(), role: item.getAttribute("role") || undefined, testid: item.getAttribute("data-testid") || undefined, firstLine: firstLineOf(item).slice(0, 60), reads: itemModeOf(item) || undefined };
      })
    };
    try { chrome.storage.local.set({ lx_mode_sync_diagnostics: lastDiagnostics }); } catch (_) {}
  }

  async function switchNativeMode(desired) {
    if (!window.LXLicense || !await window.LXLicense.requireActive()) return "failed";
    const trigger = findModeTrigger();
    const log = [];
    if (!trigger) {
      if (findComposer()) recordDiagnostics(desired, "", null, { roots: function () { return []; } }, ["no-mode-button"]);
      return "missing";
    }
    const before = triggerModeOf(trigger);
    if (before === desired) return "ok";
    const watcher = watchAdded();
    activeTrigger = trigger;
    try {
      if (await openModeMenu(trigger, watcher, log)) {
        if (await pickModeItem(desired, watcher, log)) { closeModeMenu(watcher); return "ok"; }
      }
      closeModeMenu(watcher);
      await sleep(150);
      if (readNativeMode() === desired) return "ok";
      if (await switchByShortcut(desired, watcher, log)) { closeModeMenu(watcher); return "ok"; }
      closeModeMenu(watcher);
      recordDiagnostics(desired, before, findModeTrigger() || trigger, watcher, log);
      return "failed";
    } finally {
      watcher.stop();
      activeTrigger = null;
    }
  }

  /* Puts Lovable's chat box on the same mode as the extension.
   * Resolves "ok", "failed" or "missing" (no Lovable chat box on screen). */
  function alignNativeMode(mode) {
    const desired = normalizeMode(mode);
    if (aligning) return aligning.then(function () { return alignNativeMode(desired); });
    lastAlignAt = Date.now();
    aligning = (async function () {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const result = await switchNativeMode(desired).catch(function () { return "failed"; });
        if (result === "ok" && await waitUntil(function () { return readNativeMode() === desired; }, 1800)) return "ok";
        await sleep(250);
      }
      return "failed";
    })().then(function (result) {
      aligning = null;
      lastNativeMode = readNativeMode();
      alignFailures = result === "failed" ? alignFailures + 1 : 0;
      return result;
    });
    return aligning;
  }

  /* Shared with the extension panel: "chat", "build" or "plan". */
  window.__lxSwitchLovableMode = function (mode) {
    if (mode !== "plan") return alignNativeMode(mode);
    userPickedOther = "plan";
    const run = function () {
      return switchNativeMode("plan").catch(function () { return "failed"; }).then(function (result) {
        lastNativeMode = readNativeMode();
        return result;
      });
    };
    return aligning ? aligning.then(run) : run();
  };

  function modeName(mode) {
    return normalizeMode(mode) === "chat" ? "Chat" : "Build";
  }

  function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return copyFallback(text); });
      }
    } catch (_) {}
    return Promise.resolve(copyFallback(text));
  }

  function copyFallback(text) {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none;";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (_) {}
    area.remove();
    return ok;
  }

  /* A page-level notice, visible even when the floating panel is folded.
   * On a failed switch it offers "Copy details" for a bug report. */
  let modeToastTimer = 0;
  function modeToast(message, kind, withDetails) {
    let el = document.getElementById("lx-mode-toast");
    if (!el) {
      const style = document.createElement("style");
      style.textContent = `
        #lx-mode-toast { box-sizing:border-box; position:fixed; left:50%; bottom:calc(max(16px, env(safe-area-inset-bottom)) + 96px); z-index:2147483646; display:flex; align-items:flex-start; gap:10px; width:max-content; max-width:min(420px, calc(100vw - 28px)); padding:12px 16px; border-radius:16px; border:1px solid rgba(167,139,250,.4); color:#f5f3ff; background:rgba(20,14,38,.94); box-shadow:0 16px 44px rgba(0,0,0,.45), inset 0 1px 0 rgba(255,255,255,.08); backdrop-filter:blur(16px); -webkit-backdrop-filter:blur(16px); font:600 13px/1.45 Inter,system-ui,sans-serif; transform:translate(-50%,12px); opacity:0; transition:opacity .2s ease, transform .2s ease; pointer-events:none; }
        #lx-mode-toast.is-visible { opacity:1; transform:translate(-50%,0); }
        #lx-mode-toast.is-visible.has-action { pointer-events:auto; }
        #lx-mode-toast .lx-dot { width:8px; height:8px; margin-top:6px; flex:0 0 auto; border-radius:50%; background:#fbbf24; box-shadow:0 0 10px #fbbf24; }
        #lx-mode-toast .lx-body { display:flex; flex-direction:column; align-items:flex-start; gap:8px; }
        #lx-mode-toast .lx-copy { display:none; padding:6px 12px; border-radius:10px; border:1px solid rgba(167,139,250,.55); color:#f5f3ff; background:rgba(124,58,237,.35); font:650 12px/1.2 Inter,system-ui,sans-serif; cursor:pointer; }
        #lx-mode-toast.has-action .lx-copy { display:inline-block; }
        #lx-mode-toast .lx-copy:focus-visible { outline:2px solid #a78bfa; outline-offset:2px; }
        #lx-mode-toast.is-success { border-color:rgba(52,211,153,.5); }
        #lx-mode-toast.is-success .lx-dot { background:#34d399; box-shadow:0 0 10px #34d399; }
        #lx-mode-toast.is-error { border-color:rgba(248,113,113,.6); }
        #lx-mode-toast.is-error .lx-dot { background:#f87171; box-shadow:0 0 10px #f87171; }
        @media (prefers-reduced-motion:reduce) { #lx-mode-toast { transition:none; } }
      `;
      (document.head || document.documentElement).appendChild(style);
      el = document.createElement("div");
      el.id = "lx-mode-toast";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      el.innerHTML = '<span class="lx-dot" aria-hidden="true"></span><span class="lx-body"><span class="lx-text"></span><button type="button" class="lx-copy">Copy details</button></span>';
      document.body.appendChild(el);
      el.querySelector(".lx-copy").addEventListener("click", function (event) {
        event.preventDefault();
        event.stopPropagation();
        const button = event.currentTarget;
        const report = JSON.stringify(lastDiagnostics || { build: MODE_SYNC_BUILD, note: "no details recorded" }, null, 2);
        copyText("LovableXPro mode sync details\n" + report).then(function (ok) {
          button.textContent = ok ? "Copied" : "Copy failed";
          setTimeout(function () { button.textContent = "Copy details"; }, 2000);
        });
      });
    }
    clearTimeout(modeToastTimer);
    el.querySelector(".lx-text").textContent = message;
    const showDetails = !!withDetails && !!lastDiagnostics;
    el.className = "is-visible" + (kind ? " is-" + kind : "") + (showDetails ? " has-action" : "");
    modeToastTimer = setTimeout(function () { el.className = ""; }, showDetails ? 12000 : (kind === "error" ? 6500 : 4200));
  }
  /* The user picked a mode in Lovable's own menu: follow it. */
  function adoptNativeMode(native) {
    activeMode = native;
    window.__LX_ACTIVE_MODE__ = activeMode;
    updateModeUI();
    syncModeToPage(activeMode);
    alignFailures = 0;
    try { chrome.storage.local.set({ lx_active_mode: activeMode }); } catch (_) {}
    setStatus(modeName(native) + " Mode active");
    modeToast("Extension switched to " + modeName(native) + " to match Lovable's chat box.", "success");
  }

  function watchNativeMode() {
    if (aligning || sending) return;
    const native = readNativeMode();
    if (!native) { lastNativeMode = ""; return; }
    if (native !== lastNativeMode) {
      const previous = lastNativeMode;
      lastNativeMode = native;
      const userChanged = !!previous;
      if (userChanged && (native === "chat" || native === "build") && native !== activeMode) {
        adoptNativeMode(native);
        return;
      }
      /* The user picked Plan or Goal themselves: leave it until they change it. */
      userPickedOther = userChanged && native !== "chat" && native !== "build" ? native : "";
    }
    if (userPickedOther && native === userPickedOther) return;
    /* No permanent lock-out: after a failed attempt wait longer (2.5s, 5s,
     * 10s … up to 20s) and keep trying, so the two never stay opposite. */
    const wait = Math.min(2500 * Math.pow(2, Math.min(alignFailures, 3)), 20000);
    if (core && core.needsNativeSwitch(activeMode, native) && Date.now() - lastAlignAt > wait) {
      alignNativeMode(activeMode);
    }
  }

  /* React to Lovable's mode button the instant it changes (text, label or
   * attributes), instead of waiting for the next poll. */
  function scheduleWatch() {
    clearTimeout(watchTimer);
    watchTimer = setTimeout(watchNativeMode, 30);
  }

  function bindNativeObserver() {
    const trigger = findModeTriggerQuick() || findModeTrigger();
    if (trigger === observedTrigger) return;
    if (nativeObserver) nativeObserver.disconnect();
    observedTrigger = trigger;
    if (!trigger || typeof MutationObserver !== "function") return;
    nativeObserver = new MutationObserver(scheduleWatch);
    nativeObserver.observe(trigger, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["aria-label", "data-state", "aria-expanded", "aria-checked", "data-mode", "title"] });
    scheduleWatch();
  }

  /* Track real taps on Lovable's mode menu (or its keyboard shortcut), so a
   * change made by the user is followed instead of undone. */
  function noteUserModeTouch(event) {
    if (!event.isTrusted) return;
    const target = event.target && event.target.closest ? event.target : null;
    if (event.type === "keydown") {
      if (event.metaKey || event.ctrlKey || event.altKey) lastUserModeTouch = Date.now();
      return;
    }
    if (!target) return;
    if (isOurUi(target)) return;
    if (target.closest("[data-testid^='project-chat-mode-'], [role='menuitemradio'], [role='menuitem'], [role='option'], [role='radio'], [data-radix-popper-content-wrapper], [data-vaul-drawer], " + MODE_TRIGGER_SELECTOR)) {
      lastUserModeTouch = Date.now();
      return;
    }
    /* Lovable's own mode button, wherever it is, and plain-button rows on
     * phones ("Build", "Chat  Free", "Plan"). */
    const trigger = observedTrigger || cachedTrigger;
    if (trigger && trigger.contains(target)) { lastUserModeTouch = Date.now(); return; }
    const row = target.closest(ITEM_SELECTOR);
    if (row && !row.closest("[contenteditable='true'], textarea") && itemModeOf(row) && !holdsSeveralModes(row)) {
      lastUserModeTouch = Date.now();
    }
  }

  /* announce: the user tapped Chat or Build in the panel, so say whether
   * Lovable's chat box followed, and offer details when it did not. */
  function requestNativeAlign(mode, announce) {
    alignFailures = 0;
    lastUserModeTouch = 0;
    userPickedOther = "";
    lastAlignAt = 0;
    while (nativeSyncTimers.length) clearTimeout(nativeSyncTimers.pop());
    nativeSyncTimers.push(setTimeout(function () {
      nativeSyncTimers.length = 0;
      const before = readNativeMode();
      alignNativeMode(mode).then(function (result) {
        if (!announce || normalizeMode(mode) !== activeMode) return;
        const wanted = modeName(mode);
        if (result === "ok") {
          if (before && before !== normalizeMode(mode)) modeToast("Lovable's chat box switched to " + wanted + ".", "success");
        } else if (result === "failed") {
          modeToast("Couldn't switch Lovable's chat box to " + wanted + ". Tap Copy details and paste it in the chat so this can be fixed.", "error", true);
        } else if (findComposer()) {
          modeToast("Couldn't find Lovable's mode button next to send. Tap Copy details and paste it in the chat so this can be fixed.", "error", true);
        }
      });
    }, 0));
  }

  function setActiveMode(mode, announce) {
    activeMode = normalizeMode(mode);
    window.__LX_ACTIVE_MODE__ = activeMode;
    updateModeUI();
    syncModeToPage(activeMode);
    requestNativeAlign(activeMode, announce);
    try {
      chrome.storage.local.set({ lx_active_mode: activeMode });
    } catch (_) {}
    return activeMode;
  }

  function getComposerText(element) {
    if (!element) return "";
    if (element.tagName === "TEXTAREA" || element.tagName === "INPUT") return element.value || "";
    return element.innerText || element.textContent || "";
  }

  function selectAll(element) {
    try {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(element);
      selection.removeAllRanges();
      selection.addRange(range);
    } catch (_) {}
  }

  /* Lexical shows paragraphs, line breaks and non-breaking spaces differently from
   * the text that went in, so the check compares words, not exact characters. */
  function sameText(a, b) {
    const clean = function (value) { return String(value || "").replace(/[\u00a0\u200b\ufeff]/g, " ").replace(/\s+/g, " ").trim(); };
    return clean(a) === clean(b);
  }

  function clearEditable(inputEl) {
    if (!getComposerText(inputEl).trim()) return;
    selectAll(inputEl);
    let ok = false;
    try { ok = document.execCommand("delete", false); } catch (_) {}
    if (!ok || getComposerText(inputEl).trim()) {
      selectAll(inputEl);
      try {
        inputEl.dispatchEvent(new InputEvent("beforeinput", { inputType: "deleteContentBackward", bubbles: true, cancelable: true }));
        inputEl.dispatchEvent(new InputEvent("input", { inputType: "deleteContentBackward", bubbles: true }));
      } catch (_) {}
    }
  }

  /* Places the prompt in Lovable's chat box. Resolves "ok", "missing" (no chat box
   * on screen) or "failed". Each way of typing starts from an empty box, so a
   * long prompt is never doubled. */
  function injectPromptText(text) {
    const inputEl = findComposer();
    if (!inputEl) return "missing";
    const value = String(text || "");
    try { inputEl.focus(); } catch (_) {}

    if (inputEl.tagName === "TEXTAREA" || inputEl.tagName === "INPUT") {
      const proto = inputEl.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
      if (descriptor && descriptor.set) descriptor.set.call(inputEl, value);
      else inputEl.value = value;
      inputEl.dispatchEvent(new Event("input", { bubbles: true }));
      inputEl.dispatchEvent(new Event("change", { bubbles: true }));
      return sameText(getComposerText(inputEl), value) ? "ok" : "failed";
    }

    const ways = [
      function () { selectAll(inputEl); return document.execCommand("insertText", false, value); },
      function () {
        selectAll(inputEl);
        inputEl.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: value, bubbles: true, cancelable: true }));
        inputEl.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: value, bubbles: true }));
      },
      function () {
        selectAll(inputEl);
        const transfer = new DataTransfer();
        transfer.setData("text/plain", value);
        inputEl.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
      }
    ];
    for (let i = 0; i < ways.length; i += 1) {
      if (i > 0) clearEditable(inputEl);
      try { ways[i](); } catch (_) {}
      if (sameText(getComposerText(inputEl), value)) return "ok";
    }
    return "failed";
  }

  function isSendButton(button) {
    if (!button || isOurUi(button)) return false;
    const label = [button.getAttribute("aria-label"), button.getAttribute("title"), button.getAttribute("data-testid"), button.id]
      .filter(Boolean).join(" ").toLowerCase();
    const text = (button.textContent || "").trim().toLowerCase();
    if (/fix|try to fix|error/.test(label + " " + text)) return false;
    return button.type === "submit" || /send|submit|chatinput-send-message-button/.test(label) || text === "send" ||
      !!button.querySelector("svg.lucide-arrow-up, svg.lucide-send");
  }

  function findSendButton(composer) {
    let node = composer;
    for (let depth = 0; node && depth < 8; depth += 1, node = node.parentElement) {
      const buttons = node.querySelectorAll ? node.querySelectorAll("button, [role='button']") : [];
      for (const button of buttons) {
        if (isSendButton(button) && isVisible(button)) return button;
      }
    }
    const fallback = document.querySelectorAll("button[aria-label*='Send' i], button[type='submit']");
    for (const button of fallback) {
      if (isSendButton(button) && isVisible(button)) return button;
    }
    return null;
  }

  function isEnabled(button) {
    return !!button && !button.disabled && button.getAttribute("aria-disabled") !== "true";
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  async function submitPrompt() {
    const composer = findComposer();
    if (!composer) return false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      const button = findSendButton(composer);
      if (isEnabled(button)) {
        button.click();
        return true;
      }
      await sleep(100);
    }
    try {
      composer.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        keyCode: 13,
        which: 13,
        bubbles: true,
        cancelable: true
      }));
      return true;
    } catch (_) {
      return false;
    }
  }

  async function sendPrompt(mode, text, successMessage) {
    if (!window.LXLicense || !await window.LXLicense.requireActive()) { setStatus("Active license required.", true); return false; }
    if (sending) return false;
    const value = String(text || "");
    if (!value.trim()) {
      setStatus("Enter a prompt first.", true);
      return false;
    }
    sending = true;
    setActiveMode(mode);
    setStatus(activeMode === "chat" ? "Sending full prompt in Chat Mode…" : "Sending buildit in Build Mode…");
    try {
      const aligned = await alignNativeMode(activeMode);
      const native = readNativeMode();
      if (aligned !== "ok" || native !== activeMode) {
        const message = "Lovable's chat box is still on " + (native ? native.charAt(0).toUpperCase() + native.slice(1) : "an unconfirmed mode") +
          ". Switch it to " + modeName(activeMode) + ", then try again.";
        setStatus(message, true);
        modeToast(message, "error", true);
        return false;
      }
      const placed = injectPromptText(value);
      if (placed === "missing") {
        setStatus("Open a project chat, then try again.", true);
        return false;
      }
      if (placed !== "ok") {
        setStatus("Couldn't place the prompt in Lovable's chat box. Try again.", true);
        return false;
      }
      const ok = await submitPrompt();
      const fallback = activeMode === "chat" ? "Prompt sent in Chat Mode." : "buildit sent.";
      setStatus(ok ? (successMessage || fallback) : "The send button was not found.", !ok);
      return ok;
    } catch (_) {
      setStatus("The prompt could not be sent.", true);
      return false;
    } finally {
      sending = false;
    }
  }

  window.__lxSendDualModePrompt = sendPrompt;

  /* The Master Prompt goes to Lovable's Personal Instructions, never the chat. */
  async function applyToInstructions(text) {
    if (!window.LXLicense || !await window.LXLicense.requireActive()) { setStatus("Active license required.", true); return; }
    const check = core && core.validateInstructionsText ? core.validateInstructionsText(text) : { ok: !!String(text || "").trim() };
    if (!check.ok) {
      setStatus(check.reason === "too_long"
        ? "Master Prompt is " + check.length.toLocaleString() + " characters — Instructions allow 10,000."
        : "Write a Master Prompt in the extension popup first.", true);
      return;
    }
    setStatus("Opening your Instructions…");
    try {
      chrome.runtime.sendMessage({ type: "LX_APPLY_INSTRUCTIONS", text: text }, function (response) {
        if (chrome.runtime.lastError || !response || !response.ok) {
          setStatus("Instructions couldn't be opened. Try again.", true);
        }
      });
    } catch (_) {
      setStatus("Reload this page, then try again.", true);
    }
  }

  function attachControls() {
    const panel = document.getElementById("zokys-vx-panel");
    const body = document.getElementById("zokys-vx-body");
    if (!panel || !body || document.getElementById("lx-dual-mode-controls")) {
      updateModeUI();
      return;
    }

    const style = document.createElement("style");
    style.id = "lx-dual-mode-style";
    style.textContent = `
      #lx-dual-mode-controls { --lx-ease:cubic-bezier(.22,1,.36,1); position:relative; z-index:6; pointer-events:auto; display:grid; gap:10px; padding:12px 14px 14px; border-top:1px solid color-mix(in oklab,var(--lxp-highlight) 12%,transparent); border-bottom:1px solid color-mix(in oklab,var(--lxp-highlight) 12%,transparent); background:linear-gradient(180deg,color-mix(in oklab,var(--lxp-text) 4%,transparent),transparent 70%); font-family:Outfit,Inter,system-ui,sans-serif; color:var(--lxp-text); }
      #zokys-vx-panel.minimized #lx-dual-mode-controls { display:none; }
      #lx-dual-mode-controls button { -webkit-appearance:none; appearance:none; margin:0; font-family:inherit; cursor:pointer; touch-action:manipulation; user-select:none; }
      #lx-dual-mode-controls button:focus-visible { box-shadow:0 0 0 2px var(--lxp-background),0 0 0 4px var(--lxp-secondary) !important; }
      #lx-dual-mode-controls svg { width:16px; height:16px; flex:0 0 auto; }
      #lx-dual-mode-controls .lx-dm-head { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:8px; min-height:20px; }
      #lx-dual-mode-controls .lx-dm-title { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font:600 12px/1.2 Outfit,Inter,system-ui,sans-serif; color:var(--lxp-muted); }
      #lx-dual-mode-controls .lx-sync { display:inline-flex; align-items:center; gap:6px; max-width:150px; padding:3px 9px 3px 7px; border-radius:999px; border:1px solid color-mix(in oklab,var(--lxp-text) 10%,transparent); background:color-mix(in oklab,var(--lxp-background) 70%,transparent); font:600 10.5px/1.3 Inter,system-ui,sans-serif; color:var(--lxp-muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      #lx-dual-mode-controls .lx-sync-dot { width:6px; height:6px; border-radius:50%; flex:0 0 auto; background:var(--lxp-muted); opacity:.7; }
      #lx-dual-mode-controls .lx-sync[data-state="synced"] { color:color-mix(in oklab,var(--lxp-success) 80%,var(--lxp-text)); border-color:color-mix(in oklab,var(--lxp-success) 28%,transparent); }
      #lx-dual-mode-controls .lx-sync[data-state="synced"] .lx-sync-dot { background:var(--lxp-success); opacity:1; box-shadow:0 0 0 3px color-mix(in oklab,var(--lxp-success) 18%,transparent); }
      #lx-dual-mode-controls .lx-sync[data-state="syncing"] { color:var(--lxp-highlight); border-color:color-mix(in oklab,var(--lxp-highlight) 30%,transparent); }
      #lx-dual-mode-controls .lx-sync[data-state="syncing"] .lx-sync-dot { background:var(--lxp-highlight); opacity:1; animation:lxDmPulse 1.2s ease-in-out infinite; }
      @keyframes lxDmPulse { 0%,100% { opacity:.35; } 50% { opacity:1; } }
      #lx-dual-mode-controls .lx-mode-pill { position:relative; display:grid; grid-template-columns:1fr 1fr; padding:4px; border-radius:16px; border:1px solid color-mix(in oklab,var(--lxp-text) 9%,transparent); background:color-mix(in oklab,var(--lxp-background) 82%,transparent); box-shadow:inset 0 1px 2px color-mix(in oklab,var(--lxp-shadow) 40%,transparent); isolation:isolate; }
      #lx-dual-mode-controls .lx-mode-thumb { position:absolute; z-index:0; top:4px; bottom:4px; left:4px; width:calc(50% - 4px); border-radius:12px; pointer-events:none; background:linear-gradient(135deg,color-mix(in oklab,var(--lxp-primary) 78%,var(--lxp-background)),color-mix(in oklab,var(--lxp-highlight) 52%,var(--lxp-background))); border:1px solid color-mix(in oklab,var(--lxp-highlight) 45%,transparent); box-shadow:inset 0 1px 0 color-mix(in oklab,var(--lxp-text) 22%,transparent),0 6px 18px -6px color-mix(in oklab,var(--lxp-primary) 70%,transparent); transform:translateX(100%); transition:transform .38s var(--lx-ease),background .3s ease,box-shadow .3s ease,border-color .3s ease; }
      #lx-dual-mode-controls .lx-mode-pill[data-mode="chat"] .lx-mode-thumb { transform:translateX(0); background:linear-gradient(135deg,color-mix(in oklab,var(--lxp-success) 62%,var(--lxp-background)),color-mix(in oklab,var(--lxp-secondary) 46%,var(--lxp-background))); border-color:color-mix(in oklab,var(--lxp-success) 45%,transparent); box-shadow:inset 0 1px 0 color-mix(in oklab,var(--lxp-text) 22%,transparent),0 6px 18px -6px color-mix(in oklab,var(--lxp-success) 60%,transparent); }
      #lx-dual-mode-controls .lx-mode-pill button { position:relative; z-index:1; display:flex; align-items:center; justify-content:center; gap:8px; min-width:0; min-height:40px; padding:0 10px; border:0; border-radius:12px; background:transparent; color:color-mix(in oklab,var(--lxp-text) 55%,transparent); font:600 13px/1 Outfit,Inter,system-ui,sans-serif; transition:color .25s ease; }
      #lx-dual-mode-controls .lx-mode-pill button span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
      #lx-dual-mode-controls .lx-mode-pill button.is-active { color:var(--lxp-text); text-shadow:0 1px 8px color-mix(in oklab,var(--lxp-shadow) 50%,transparent); }
      #lx-dual-mode-controls .lx-actions { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
      #lx-dual-mode-controls .lx-action { position:relative; display:grid; grid-template-columns:auto minmax(0,1fr); align-items:center; gap:9px; min-height:46px; padding:6px 12px 6px 6px; border-radius:14px; text-align:left; overflow:hidden; transition:transform .2s var(--lx-ease),border-color .2s ease,box-shadow .2s ease,background .2s ease; }
      #lx-dual-mode-controls .lx-action:active { transform:scale(.97); }
      #lx-dual-mode-controls .lx-ico { display:grid; place-items:center; width:32px; height:32px; border-radius:10px; }
      #lx-dual-mode-controls .lx-copy { display:grid; gap:2px; min-width:0; }
      #lx-dual-mode-controls .lx-label { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font:650 13px/1.15 Outfit,Inter,system-ui,sans-serif; }
      #lx-dual-mode-controls .lx-hint { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font:500 10.5px/1.2 Inter,system-ui,sans-serif; opacity:.68; }
      #lx-dual-mode-controls #lx-btn-master { color:var(--lxp-text); border:1px solid color-mix(in oklab,var(--lxp-secondary) 26%,transparent); background:linear-gradient(160deg,color-mix(in oklab,var(--lxp-secondary) 10%,var(--lxp-surface)),color-mix(in oklab,var(--lxp-surface) 80%,transparent)); box-shadow:inset 0 1px 0 color-mix(in oklab,var(--lxp-text) 8%,transparent); }
      #lx-dual-mode-controls #lx-btn-master .lx-ico { color:var(--lxp-secondary); background:color-mix(in oklab,var(--lxp-secondary) 16%,transparent); box-shadow:inset 0 0 0 1px color-mix(in oklab,var(--lxp-secondary) 30%,transparent); }
      #lx-dual-mode-controls #lx-btn-buildit { color:var(--lxp-text); border:1px solid color-mix(in oklab,var(--lxp-highlight) 50%,transparent); background:linear-gradient(135deg,color-mix(in oklab,var(--lxp-primary) 70%,var(--lxp-background)),color-mix(in oklab,var(--lxp-primary) 82%,var(--lxp-highlight))); box-shadow:inset 0 1px 0 color-mix(in oklab,var(--lxp-text) 28%,transparent),0 8px 22px -8px color-mix(in oklab,var(--lxp-primary) 80%,transparent); }
      #lx-dual-mode-controls #lx-btn-buildit .lx-ico { background:color-mix(in oklab,var(--lxp-text) 16%,transparent); box-shadow:inset 0 0 0 1px color-mix(in oklab,var(--lxp-text) 22%,transparent); }
      #lx-dual-mode-controls #lx-btn-buildit::after { content:""; position:absolute; inset:0; background:linear-gradient(105deg,transparent 30%,color-mix(in oklab,var(--lxp-text) 18%,transparent) 50%,transparent 70%); transform:translateX(-120%); pointer-events:none; }
      @media (hover:hover) {
        #lx-dual-mode-controls .lx-mode-pill button:not(.is-active):hover { color:color-mix(in oklab,var(--lxp-text) 85%,transparent); }
        #lx-dual-mode-controls #lx-btn-master:hover { border-color:color-mix(in oklab,var(--lxp-secondary) 55%,transparent); transform:translateY(-1px); }
        #lx-dual-mode-controls #lx-btn-buildit:hover { transform:translateY(-1px); box-shadow:inset 0 1px 0 color-mix(in oklab,var(--lxp-text) 30%,transparent),0 12px 28px -8px color-mix(in oklab,var(--lxp-primary) 90%,transparent); }
        #lx-dual-mode-controls #lx-btn-buildit:hover::after { transform:translateX(120%); transition:transform .7s var(--lx-ease); }
      }
      #lx-dual-status { position:absolute; left:50%; bottom:calc(100% + 10px); width:max-content; max-width:min(320px,calc(100vw - 40px)); padding:8px 12px; border:1px solid color-mix(in oklab,var(--lxp-highlight) 28%,transparent); border-radius:999px; color:var(--lxp-text); background:color-mix(in oklab,var(--lxp-background) 92%,transparent); box-shadow:0 10px 30px color-mix(in oklab,var(--lxp-shadow) 38%,transparent),inset 0 1px 0 color-mix(in oklab,var(--lxp-text) 12%,transparent); backdrop-filter:blur(16px); font:600 11px/1.35 Inter,system-ui,sans-serif; text-align:center; overflow-wrap:anywhere; opacity:0; visibility:hidden; transform:translate(-50%,7px) scale(.97); transition:opacity .2s ease,transform .2s ease,visibility .2s; pointer-events:none; }
      #lx-dual-status.is-visible { opacity:1; visibility:visible; transform:translate(-50%,0) scale(1); }
      #lx-dual-status.is-error { border-color:color-mix(in oklab,var(--lxp-danger) 58%,transparent); }
      @media (max-width:360px) { #lx-dual-mode-controls { gap:8px; padding:10px 10px 12px; } #lx-dual-mode-controls .lx-hint { display:none; } #lx-dual-mode-controls .lx-action { min-height:42px; gap:7px; padding-right:8px; } #lx-dual-mode-controls .lx-ico { width:28px; height:28px; } #lx-dual-mode-controls .lx-label,#lx-dual-mode-controls .lx-mode-pill button { font-size:12px; } }
      @media (prefers-reduced-motion:reduce) { #lx-dual-mode-controls *,#lx-dual-status { transition:none !important; animation:none !important; } }
    `;

    const controls = document.createElement("div");
    controls.id = "lx-dual-mode-controls";
    controls.innerHTML = `
      <div class="lx-dm-head">
        <span class="lx-dm-title">Prompt mode</span>
        <span class="lx-sync" id="lx-sync-chip" data-state="idle" role="status" aria-live="polite"><span class="lx-sync-dot" aria-hidden="true"></span><span id="lx-sync-text">Lovable</span></span>
      </div>
      <div class="lx-mode-pill" role="group" aria-label="Prompt mode">
        <span class="lx-mode-thumb" aria-hidden="true"></span>
        <button type="button" id="lx-pill-chat" title="Chat Mode sends the complete prompt natively">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z"/></svg>
          <span>Chat</span>
        </button>
        <button type="button" id="lx-pill-build" title="Build Mode uses the existing short-command pipeline">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z"/></svg>
          <span>Build</span>
        </button>
      </div>
      <div class="lx-actions">
        <button type="button" id="lx-btn-master" class="lx-action" title="Save the Master Prompt to your Lovable Instructions">
          <span class="lx-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 1.7 4.3L18 9l-4.3 1.7L12 15l-1.7-4.3L6 9l4.3-1.7z"/><path d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg></span>
          <span class="lx-copy"><span class="lx-label">Master Prompt</span><span class="lx-hint">Save to Instructions</span></span>
        </button>
        <button type="button" id="lx-btn-buildit" class="lx-action" title="Switch to Build Mode and send buildit">
          <span class="lx-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m13 2-9 12h7l-1 8 10-13h-7z"/></svg></span>
          <span class="lx-copy"><span class="lx-label">buildit</span><span class="lx-hint">Start building</span></span>
        </button>
      </div>
      <span id="lx-dual-status" role="status" aria-live="polite"></span>
    `;
    panel.insertBefore(style, body);
    panel.insertBefore(controls, body);

    document.getElementById("lx-pill-chat").addEventListener("click", async function (event) {
      event.preventDefault();
      event.stopPropagation();
      if (!window.LXLicense || !await window.LXLicense.requireActive()) { setStatus("Active license required.", true); return; }
      setActiveMode("chat", true);
      setStatus("Chat Mode active");
    });
    document.getElementById("lx-pill-build").addEventListener("click", async function (event) {
      event.preventDefault();
      event.stopPropagation();
      if (!window.LXLicense || !await window.LXLicense.requireActive()) { setStatus("Active license required.", true); return; }
      setActiveMode("build", true);
      setStatus("Build Mode active");
    });
    document.getElementById("lx-btn-master").addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      chrome.storage.local.get(["lx_master_prompt"], function (stored) {
        const text = (stored && stored.lx_master_prompt) || (core && core.DEFAULT_MASTER_PROMPT) || "";
        applyToInstructions(text);
      });
    });
    document.getElementById("lx-btn-buildit").addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      sendPrompt("build", core ? core.BUILD_COMMAND : "buildit", "buildit sent.");
    });
    updateModeUI();
  }

  try {
    chrome.storage.local.get(["lx_active_mode"], function (stored) {
      setActiveMode(stored && stored.lx_active_mode);
    });
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== "local" || !changes.lx_active_mode) return;
      activeMode = normalizeMode(changes.lx_active_mode.newValue);
      window.__LX_ACTIVE_MODE__ = activeMode;
      updateModeUI();
      syncModeToPage(activeMode);
      if (readNativeMode() !== activeMode && !aligning && !nativeSyncTimers.length) requestNativeAlign(activeMode);
    });
  } catch (_) {
    setActiveMode("build");
  }

  chrome.runtime.onMessage.addListener(function (request, _sender, sendResponse) {
    if (!request || request.action !== "INJECT_PROMPT") return;
    sendPrompt(request.mode, request.text).then(function (ok) {
      sendResponse(ok ? { status: "success" } : { status: "failed", reason: "input_not_found" });
    });
    return true;
  });

  /* Safety check: never let a message go out while Lovable's chat box is on a
   * different mode than the extension. Stop it, fix the mode, ask to resend. */
  function isComposerEnter(event) {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.altKey) return false;
    const composer = findComposer();
    return !!(composer && event.target && composer.contains(event.target));
  }

  function guardSend(event) {
    if (!event.isTrusted || sending || !core || !core.needsNativeSwitch) return;
    if (event.type === "keydown") {
      if (!isComposerEnter(event)) return;
    } else {
      const button = event.target && event.target.closest ? event.target.closest("button, [role='button']") : null;
      if (!button || isOurUi(button) || !isSendButton(button)) return;
    }
    const native = readNativeMode();
    if (!core.needsNativeSwitch(activeMode, native) || (userPickedOther && native === userPickedOther)) return;

    event.preventDefault();
    event.stopImmediatePropagation();
    const wanted = modeName(activeMode);
    const current = native.charAt(0).toUpperCase() + native.slice(1);
    modeToast("Not sent: Lovable's chat box is on " + current + " but the extension is on " + wanted + ". Switching it to " + wanted + "…");
    alignNativeMode(activeMode).then(function (result) {
      if (result === "ok") {
        modeToast("Lovable's chat box is now on " + wanted + ". Press send again.", "success");
      } else {
        modeToast("Not sent: switch Lovable's chat box to " + wanted + " (the menu next to send), then press send again.", "error", true);
      }
    });
  }

  window.addEventListener("click", guardSend, true);
  window.addEventListener("keydown", guardSend, true);
  ["pointerdown", "click", "keydown"].forEach(function (type) {
    document.addEventListener(type, noteUserModeTouch, true);
  });
  setInterval(function () { bindNativeObserver(); watchNativeMode(); updateSyncChip(); }, 800);

  attachControls();
  const observer = new MutationObserver(function () { attachControls(); bindNativeObserver(); });
  observer.observe(document.documentElement, { childList: true, subtree: true });
})();
