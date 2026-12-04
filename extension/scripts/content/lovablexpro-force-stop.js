/**
 * LovableXPro — silent stop for Lovable's automatic error-fix prompt.
 *
 * When a NEW chat message appears that starts with Lovable's template
 * "For the code present, I get the error below…", the generation it starts is
 * stopped at once (before it can spend credits). Nothing else is ever stopped:
 *  - only a message that STARTS with that one phrase is a trigger; a prompt that
 *    merely mentions the phrase (e.g. a long prompt about this feature) is not
 *  - the extension's own successful sends (Lovable's "Fix build error" card,
 *    shown as "LovableXPro") are never stopped
 *  - only messages that appear after the page was opened, at the bottom of the
 *    chat, are considered, so old chat history is never re-judged
 *  - only the real Stop control of the composer is pressed; the microphone,
 *    attach, mode and Send controls are never touched
 *  - nothing is shown on screen (no toast, no badge)
 * A Stop control that goes stale (pressed but generation keeps running) is
 * pressed again in different ways and the page's own cancel request is replayed
 * through the stop relay (lovablexpro-stop-relay.js, MAIN world).
 * Works on phone and desktop layouts (no hover, no fixed sizes, no keyboard needed).
 */
(function () {
  "use strict";
  if (window.__lovablexproForceStopV2__) return;
  window.__lovablexproForceStopV2__ = true;
  if (!/(^|\.)lovable\.dev$/i.test(location.hostname || "")) return;

  /* The ONE trigger phrase, and the same phrase anchored to the start of a message. */
  var PHRASE_RE = /for\s+the\s+code\s+present[,\s]+i\s+get\s+the\s+error\s+below/i;
  var START_RE = /^\s*for\s+the\s+code\s+present[,\s]+i\s+get\s+the\s+error\s+below/i;
  var PLACEHOLDERS = [".", "prompt.intxt", "prompt.txt"];
  /* Lovable's own error-fix card carries one of these titles (our method succeeded). */
  var METHOD_LABEL_RE = /^(UsagiAutoX|Fix build error|LovableXPro|\u26A1\s*LovableXPro)$/i;
  var MESSAGE_SEL = "[data-message], [data-message-id], [data-testid='chat-message'], [data-testid='user-message'], [data-role='user'], [data-message-role='user']";

  var BASELINE_MS = 4000;       /* after load / navigation: existing history is only recorded */
  var APPEAR_MS = 12000;        /* how long we wait for the Stop control after a trigger */
  var STOP_MAX_MS = 30000;      /* how long we keep pressing a stale Stop control */
  var GONE_MS = 1200;           /* the Stop control must stay gone this long to count as stopped */
  var TICK_MS = 120;
  var MAX_TEXT = 8000;
  var HEAD_CHARS = 80;          /* a short header ("You", a time) may sit before the phrase */
  var RUNNING_GRACE_MS = 6000;  /* a repeated old text counts only if generation just began */

  var baselineUntil = Date.now() + BASELINE_MS;
  var lastHref = location.href;
  var historyKeys = Object.create(null);
  var handledNodes = typeof WeakSet === "function" ? new WeakSet() : null;
  var burst = null;
  var queue = [];
  var queued = false;
  var stopSeenSince = 0;

  /* ---------- helpers ---------- */
  function norm(text) { return String(text || "").replace(/\s+/g, " ").trim(); }

  function keyOf(text) {
    var t = norm(text);
    var h = 5381;
    for (var i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0;
    return t.length + ":" + h;
  }

  /* True only when the text STARTS with Lovable's template phrase. */
  function isErrorPrompt(text) { return START_RE.test(String(text || "")); }

  /* Text left in the wrapper after the TS error line; "" means nothing the user wrote. */
  function innerOfWrapper(text) {
    var m = String(text || "").match(/error\s+TS\d+\s*:\s*([\s\S]*)$/i);
    return norm((m ? m[1] : "").replace(/```\s*$/, ""));
  }

  function isOurUi(el) {
    return !!(el && el.closest && el.closest("#zokys-vx-root, #trivis-vx-root, #lx-mode-toast, [id^='lx-'], [id^='zokys-']"));
  }

  function isEditable(el) {
    return !!(el && el.closest && el.closest("textarea, input, [contenteditable='true'], [contenteditable=''], [role='textbox']"));
  }

  function isVisible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    var cs = window.getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none" && cs.pointerEvents !== "none";
  }

  function inViewport(el) {
    var r = el.getBoundingClientRect();
    return r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
  }

  function getComposer() {
    var sels = [
      "[contenteditable='true'][data-lexical-editor]",
      "[contenteditable='true'][role='textbox']",
      "textarea",
      "div[contenteditable='true']"
    ];
    var fallback = null;
    for (var s = 0; s < sels.length; s++) {
      var list = document.querySelectorAll(sels[s]);
      for (var i = 0; i < list.length; i++) {
        var el = list[i];
        if (isOurUi(el)) continue;
        if (isVisible(el) && inViewport(el)) return el;
        if (!fallback) fallback = el;
      }
    }
    return fallback;
  }

  /* ---------- Stop control (the microphone is never a candidate) ---------- */
  var MIC_RE = /mic|voice|transcri|dictat|record|speech|audio|waveform|listen/i;
  var NOT_STOP_RE = /attach|upload|plus|add|mode|menu|actions|image|file|emoji|send message|chevron/i;

  function attrText(el) {
    return [
      el.getAttribute("aria-label"), el.getAttribute("title"), el.getAttribute("data-testid"),
      el.getAttribute("data-tooltip"), el.id
    ].filter(Boolean).join(" ");
  }

  function svgText(el) {
    var out = [];
    var svgs = el.querySelectorAll ? el.querySelectorAll("svg") : [];
    for (var i = 0; i < svgs.length; i++) {
      var s = svgs[i];
      out.push(s.getAttribute("class") || "", s.getAttribute("aria-label") || "", s.getAttribute("data-icon") || "");
      var t = s.querySelector("title");
      if (t) out.push(t.textContent || "");
    }
    return out.join(" ");
  }

  function isMicLike(el) {
    return MIC_RE.test(attrText(el)) || MIC_RE.test(svgText(el)) || MIC_RE.test(String(el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className || ""));
  }

  /* A lone filled square (the usual "stop" glyph) — never a microphone, which also has paths/lines. */
  function hasSquareStopIcon(el) {
    var svgs = el.querySelectorAll ? el.querySelectorAll("svg") : [];
    for (var i = 0; i < svgs.length; i++) {
      var s = svgs[i];
      var cls = String(s.getAttribute("class") || "");
      if (/lucide-(square|stop|circle-stop)\b/i.test(cls) || /\bstop\b/i.test(cls + " " + (s.getAttribute("data-icon") || ""))) return true;
      var shapes = s.querySelectorAll("rect, path, circle, line, polyline, polygon, ellipse");
      if (shapes.length === 1 && shapes[0].tagName.toLowerCase() === "rect") {
        var w = parseFloat(shapes[0].getAttribute("width")), h = parseFloat(shapes[0].getAttribute("height"));
        if (!isNaN(w) && !isNaN(h) && Math.abs(w - h) <= 1) return true;
      }
    }
    return false;
  }

  var EXPLICIT_STOP_RE = /(^|[\s_.\-/])(stop|abort)([\s_.\-/]|$)|cancel[\s_-]*(generation|request|response|stream)/i;

  /* allowDisabled: a stale Stop control (greyed out after a failed press) still counts as present. */
  function isStopControl(btn, allowDisabled) {
    if (!btn || isOurUi(btn) || !isVisible(btn)) return false;
    if (!allowDisabled && (btn.disabled || btn.getAttribute("aria-disabled") === "true")) return false;
    if (isMicLike(btn)) return false;
    var label = attrText(btn);
    if (EXPLICIT_STOP_RE.test(label)) return true;
    var visibleText = norm(btn.textContent);
    if (visibleText.length <= 16 && /^(stop|stop generating|stop generation|stopping…?|stopping\.\.\.)$/i.test(visibleText)) return true;
    /* Icon-only send/stop toggle showing a square (phones render the stop control this way). */
    if (NOT_STOP_RE.test(label) && !/send/i.test(label)) return false;
    if (visibleText.length === 0 && hasSquareStopIcon(btn) && !btn.querySelector("svg.lucide-arrow-up, svg.lucide-send")) return true;
    return false;
  }

  function findStopControl(allowDisabled) {
    var composer = getComposer();
    var seen = [];
    var node = composer;
    for (var depth = 0; node && depth < 10; depth++, node = node.parentElement) {
      var btns = node.querySelectorAll ? node.querySelectorAll("button, [role='button']") : [];
      for (var i = 0; i < btns.length; i++) {
        if (seen.indexOf(btns[i]) !== -1) continue;
        seen.push(btns[i]);
        if (isStopControl(btns[i], allowDisabled) && !(btns[i].closest && btns[i].closest("[role='dialog'], [role='menu'], [role='listbox']"))) return btns[i];
      }
    }
    /* Anywhere else: only controls that explicitly say Stop/Abort and sit on screen. */
    var all = document.querySelectorAll("button[aria-label], [role='button'][aria-label], button[data-testid], [role='button'][data-testid]");
    for (var j = 0; j < all.length; j++) {
      var b = all[j];
      if (!EXPLICIT_STOP_RE.test(attrText(b))) continue;
      if (b.closest && b.closest("[role='dialog'], [role='menu'], [role='listbox']")) continue;
      if (isStopControl(b, allowDisabled) && inViewport(b)) return b;
    }
    return null;
  }

  function fireAll(el, pointerType) {
    var r = el.getBoundingClientRect();
    var x = r.left + r.width / 2, y = r.top + r.height / 2;
    var base = { bubbles: true, cancelable: true, composed: true, view: window, button: 0, clientX: x, clientY: y };
    function fire(Type, name, extra) {
      try { el.dispatchEvent(new Type(name, Object.assign({}, base, extra || {}))); } catch (_) {}
    }
    var P = typeof PointerEvent === "function" ? PointerEvent : MouseEvent;
    var ptr = { pointerId: pointerType === "touch" ? 2 : 1, pointerType: pointerType, isPrimary: true };
    fire(P, "pointerover", ptr);
    fire(P, "pointerdown", Object.assign({ buttons: 1 }, ptr));
    fire(MouseEvent, "mousedown", { buttons: 1 });
    fire(P, "pointerup", ptr);
    fire(MouseEvent, "mouseup");
    fire(MouseEvent, "click");
  }

  /* Each press is exactly one click on the Stop control; later presses vary how it
   * is delivered, because a stale control may only answer one of them. */
  function press(el, attempt) {
    var way = attempt % 3;
    if (way === 0) { fireAll(el, "mouse"); return; }
    if (way === 1) {
      try { if (typeof el.focus === "function") el.focus({ preventScroll: true }); } catch (_) {}
      try { el.click(); } catch (_) { fireAll(el, "mouse"); }
      return;
    }
    fireAll(el, "touch");
  }

  function pressEscape() {
    var init = { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true, cancelable: true, composed: true };
    var targets = [getComposer(), document.activeElement, document, window];
    for (var i = 0; i < targets.length; i++) {
      var t = targets[i];
      if (!t || !t.dispatchEvent) continue;
      try { t.dispatchEvent(new KeyboardEvent("keydown", init)); } catch (_) {}
      try { t.dispatchEvent(new KeyboardEvent("keyup", init)); } catch (_) {}
    }
  }

  /* Ask the MAIN-world relay to replay the page's own cancel request. */
  function requestNetworkCancel() {
    try { window.postMessage({ source: "LXP_STOP", type: "FORCE_CANCEL" }, "*"); } catch (_) {}
  }

  /* ---------- the stop loop: press, check, press again while it stays ---------- */
  function startBurst(appearMs) {
    var now = Date.now();
    var wait = typeof appearMs === "number" ? appearMs : APPEAR_MS;
    if (burst) { burst.appearUntil = Math.max(burst.appearUntil, now + wait); return; }
    burst = { appearUntil: now + wait, firstPressAt: 0, lastPressAt: 0, presses: 0, goneSince: 0, lastCancelAt: 0 };
    tick();
  }

  function endBurst() { burst = null; }

  function gapAfter(presses) { return Math.min(1500, 250 + presses * 200); }

  function tick() {
    var b = burst;
    if (!b) return;
    var now = Date.now();
    var live = findStopControl(true);
    if (!live) {
      if (b.firstPressAt) {
        if (!b.goneSince) b.goneSince = now;
        if (now - b.goneSince >= GONE_MS) return endBurst();   /* generation has ended */
      } else if (now > b.appearUntil) {
        return endBurst();                                     /* no generation to stop */
      }
    } else {
      b.goneSince = 0;
      if (b.firstPressAt && now - b.firstPressAt > STOP_MAX_MS) return endBurst();
      if (!b.presses || now - b.lastPressAt >= gapAfter(b.presses)) {
        var target = findStopControl(false);
        if (target) {
          press(target, b.presses);
          if (!b.presses) pressEscape();
          b.presses++;
          b.lastPressAt = now;
        }
        if (!b.firstPressAt) b.firstPressAt = now;
        /* Still on screen after a press (or greyed out): the control is stale. */
        if ((b.presses >= 2 || !target) && now - b.lastCancelAt > 1500) {
          b.lastCancelAt = now;
          requestNetworkCancel();
        }
      }
    }
    setTimeout(tick, TICK_MS);
  }

  /* How long the Stop control has been on screen; tells a fresh generation from an old one. */
  function trackStopPresence() {
    try {
      var present = !!findStopControl(true);
      if (present && !stopSeenSince) stopSeenSince = Date.now();
      if (!present) stopSeenSince = 0;
    } catch (_) {}
  }

  /* ---------- detecting the error prompt ---------- */
  function resetBaselineOnNavigation() {
    if (location.href !== lastHref) {
      lastHref = location.href;
      baselineUntil = Date.now() + BASELINE_MS;
    }
  }

  function inBaseline() { return Date.now() < baselineUntil; }

  function textOf(el) { return el ? el.textContent || "" : ""; }

  /* The message that carries the phrase, or null when the phrase is not at its start. */
  function messageFor(node) {
    var el = node && node.nodeType === 3 ? node.parentElement : node;
    if (!el || el.nodeType !== 1) return null;
    /* smallest element holding the phrase */
    var first = null;
    var cur = el;
    for (var i = 0; cur && i < 10; i++, cur = cur.parentElement) {
      var t = textOf(cur);
      if (t.length > MAX_TEXT) break;
      if (PHRASE_RE.test(t)) { first = cur; break; }
    }
    if (!first || !isErrorPrompt(textOf(first))) return null;
    var msg = first.closest ? first.closest(MESSAGE_SEL) : null;
    if (msg && !isOurUi(msg)) {
      var mt = norm(textOf(msg));
      if (mt.length > MAX_TEXT) return null;
      var at = mt.search(PHRASE_RE);
      return at >= 0 && at <= HEAD_CHARS ? msg : null;
    }
    /* No known message wrapper: climb while the text still starts with the phrase. */
    var top = first;
    cur = first.parentElement;
    for (var j = 0; cur && j < 4; j++, cur = cur.parentElement) {
      if (cur === document.body || cur === document.documentElement || /^(MAIN|BODY|HTML)$/.test(cur.tagName)) break;
      if (cur.getAttribute && cur.getAttribute("role") === "log") break;
      var ct = textOf(cur);
      /* Never grow into the chat list: another copy of the phrase means another message. */
      if (ct.length > MAX_TEXT || !isErrorPrompt(ct) || countPhrase(ct) > 1) break;
      top = cur;
    }
    return top;
  }

  function countPhrase(text) {
    var m = String(text || "").match(/for\s+the\s+code\s+present[,\s]+i\s+get\s+the\s+error\s+below/gi);
    return m ? m.length : 0;
  }

  /* The extension's own successful send: Lovable renders it as an error-fix card
   * titled "Fix build error" (shown as "LovableXPro"). Never stop those. */
  function isMethodCard(msg) {
    var scope = msg;
    for (var i = 0; scope && i < 4; i++, scope = scope.parentElement) {
      if (i > 0 && (textOf(scope).length > MAX_TEXT + 400 || countPhrase(textOf(scope)) > 1)) break;
      if (scope.querySelector && scope.querySelector(".lxp-message-label")) return true;
      var leaves = scope.querySelectorAll ? scope.querySelectorAll("span, p, div, strong, b, em, i, h1, h2, h3, h4, h5, h6") : [];
      for (var k = 0; k < leaves.length && k < 400; k++) {
        var leaf = leaves[k];
        if (leaf.children.length) continue;
        if (METHOD_LABEL_RE.test(norm(leaf.textContent))) return true;
      }
      if (scope.matches && scope.matches(MESSAGE_SEL)) break;
    }
    return false;
  }

  function scrollParent(el) {
    for (var cur = el && el.parentElement; cur && cur !== document.body && cur !== document.documentElement; cur = cur.parentElement) {
      var oy = window.getComputedStyle(cur).overflowY;
      if ((oy === "auto" || oy === "scroll" || oy === "overlay") && cur.scrollHeight > cur.clientHeight + 4) return cur;
    }
    return null;
  }

  /* New messages land at the bottom of the chat; re-rendered history does not. */
  function isNearBottom(el) {
    var r = el.getBoundingClientRect();
    var sc = scrollParent(el);
    if (sc) {
      var cr = sc.getBoundingClientRect();
      var fromBottom = sc.scrollHeight - (r.bottom - cr.top + sc.scrollTop);
      return fromBottom < Math.max(1500, sc.clientHeight * 2.5);
    }
    var doc = document.scrollingElement || document.documentElement;
    var fromDocBottom = doc.scrollHeight - (r.bottom + (window.scrollY || 0));
    return fromDocBottom < Math.max(1500, (window.innerHeight || 800) * 2.5);
  }

  var SKIP_TAGS = { SCRIPT: 1, STYLE: 1, HEAD: 1, TITLE: 1, NOSCRIPT: 1, TEMPLATE: 1 };

  /* An added subtree (or the whole page at start) can hold many messages: judge
   * each place the phrase appears on its own, from the smallest element up. */
  function handleCandidate(node) {
    if (!node) return;
    if (node.nodeType === 3) return handleOne(node.parentElement);
    if (node.nodeType !== 1 || SKIP_TAGS[node.tagName]) return;
    if (!PHRASE_RE.test(node.textContent || "")) return;
    var found = 0;
    try {
      var walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      var t;
      while ((t = walker.nextNode()) && found < 50) {
        if (!/for\s+the\s+code/i.test(t.nodeValue || "")) continue;
        var parent = t.parentElement;
        if (!parent || SKIP_TAGS[parent.tagName]) continue;
        found++;
        handleOne(parent);
      }
    } catch (_) {}
    if (!found && (node.textContent || "").length <= MAX_TEXT) handleOne(node);
  }

  function handleOne(el) {
    if (!el || isOurUi(el) || isEditable(el)) return;
    if (SKIP_TAGS[el.tagName]) return;
    var msg = messageFor(el);
    if (!msg || isOurUi(msg) || isEditable(msg)) return;
    if (handledNodes && handledNodes.has(msg)) return;
    var text = textOf(msg);
    var key = keyOf(text);
    if (inBaseline()) {
      if (handledNodes) handledNodes.add(msg);
      historyKeys[key] = true;
      return;
    }
    if (isMethodCard(msg)) { if (handledNodes) handledNodes.add(msg); return; }
    if (!isNearBottom(msg)) { if (handledNodes) handledNodes.add(msg); return; }
    if (handledNodes) handledNodes.add(msg);
    /* The same text as an old message: only a fresh generation counts (not a re-render). */
    if (historyKeys[key] && stopSeenSince && Date.now() - stopSeenSince > RUNNING_GRACE_MS) return;
    startBurst();
  }

  function flush() {
    queued = false;
    resetBaselineOnNavigation();
    var batch = queue;
    queue = [];
    for (var i = 0; i < batch.length; i++) {
      try { handleCandidate(batch[i]); } catch (_) {}
    }
    try { clearErrorFromComposer(); } catch (_) {}
  }

  function enqueue(node) {
    if (!node) return;
    queue.push(node);
    if (queued) return;
    queued = true;
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(flush); else setTimeout(flush, 16);
  }

  /* ---------- composer: never leave Lovable's bare template in the box ---------- */
  function composerText(el) {
    if (!el) return "";
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") return el.value || "";
    return el.innerText || el.textContent || "";
  }

  function clearComposer(el) {
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      var proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      var setter = Object.getOwnPropertyDescriptor(proto, "value");
      if (setter && setter.set) setter.set.call(el, ""); else el.value = "";
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    el.focus();
    try {
      var sel = window.getSelection();
      var range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
    } catch (_) {}
    var ok = false;
    try { ok = document.execCommand("delete", false); } catch (_) {}
    if (!ok || composerText(el).trim()) {
      el.dispatchEvent(new InputEvent("beforeinput", { inputType: "deleteContentBackward", bubbles: true, cancelable: true }));
    }
  }

  /* Only a composer that STARTS with the template and carries nothing the user wrote
   * (empty or our file placeholder) is cleared. A prompt that merely mentions the
   * phrase, and a wrapper around the user's own words, are always left alone. */
  function clearErrorFromComposer() {
    var composer = getComposer();
    if (!composer) return;
    var text = composerText(composer);
    if (!text || !isErrorPrompt(text)) return;
    var inner = innerOfWrapper(text);
    if (inner && PLACEHOLDERS.indexOf(inner) === -1) return;
    clearComposer(composer);
  }

  /* The user sending a new message before any Stop was pressed cancels the wait,
   * so their own new generation is never stopped. */
  function onUserSend(event) {
    if (!event.isTrusted || !burst || burst.firstPressAt) return;
    var composer = getComposer();
    if (event.type === "keydown") {
      if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
      if (!composer || !event.target || !composer.contains(event.target)) return;
      endBurst();
      return;
    }
    var btn = event.target && event.target.closest ? event.target.closest("button, [role='button']") : null;
    if (!btn || isOurUi(btn) || isStopControl(btn, true) || isMicLike(btn)) return;
    var label = (attrText(btn) + " " + norm(btn.textContent)).toLowerCase();
    if (/send|submit/.test(label) || btn.querySelector("svg.lucide-arrow-up, svg.lucide-send")) endBurst();
  }

  /* ---------- wiring ---------- */
  function start() {
    document.addEventListener("click", onUserSend, true);
    document.addEventListener("keydown", onUserSend, true);
    var root = document.body || document.documentElement;
    /* Existing history is recorded, never judged. */
    enqueue(root);
    try {
      new MutationObserver(function (records) {
        for (var i = 0; i < records.length; i++) {
          var r = records[i];
          if (r.type === "childList") {
            for (var j = 0; j < r.addedNodes.length; j++) enqueue(r.addedNodes[j]);
          } else if (r.type === "characterData") {
            enqueue(r.target);
          }
        }
      }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    } catch (_) {}
    /* Safety net for streams that update text in place. */
    setInterval(function () {
      resetBaselineOnNavigation();
      var nodes = document.querySelectorAll("[data-message], [data-message-id], [class*='message' i], [class*='bubble' i], article, [role='log'] > div");
      for (var i = Math.max(0, nodes.length - 6); i < nodes.length; i++) enqueue(nodes[i]);
    }, 1500);
    setInterval(trackStopPresence, 700);
  }

  window.__lovablexproForceStop = {
    isErrorPrompt: isErrorPrompt,
    innerOfWrapper: innerOfWrapper,
    isStopControl: isStopControl,
    isMicLike: isMicLike,
    /* One precise press of the real Stop control. */
    stopNow: function () {
      var stop = findStopControl(false);
      if (stop) press(stop, 0);
      pressEscape();
      return !!stop;
    },
    /* The panel's Stop button: keep pressing until generation has really stopped. */
    stopUntilStopped: function () {
      var present = !!findStopControl(true);
      startBurst(1500);
      return present;
    }
  };

  if (document.body) start(); else document.addEventListener("DOMContentLoaded", start, { once: true });
})();
