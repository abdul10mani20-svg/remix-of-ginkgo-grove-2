/* Master Prompt → Lovable Personal Instructions.
 * Runs on every Lovable page; acts only on /settings/personal-instructions
 * when a fresh request is waiting. Fills the box and waits for Lovable's
 * own automatic save (or presses Update on older layouts). */
(function () {
  "use strict";

  if (window.__lxDualModeInstructions__) return;
  window.__lxDualModeInstructions__ = true;

  const core = globalThis.LXDualMode || {};
  const PENDING_KEY = core.INSTRUCTIONS_PENDING_KEY || "lx_pending_instructions";
  let running = false;
  let toastTimer = 0;

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function onInstructionsPage() {
    return core.isInstructionsPath
      ? core.isInstructionsPath(location.pathname)
      : /^\/settings\/personal-instructions\/?$/.test(location.pathname);
  }

  function isCurrent(request) {
    if (core.isCurrentInstructionsRequest) return core.isCurrentInstructionsRequest(request);
    return !!(request && typeof request.text === "string" && request.text.trim());
  }

  /* ---------- toast ---------- */
  function toast(message, kind) {
    let el = document.getElementById("lx-instructions-toast");
    if (!el) {
      const style = document.createElement("style");
      style.textContent = `
        #lx-instructions-toast { position:fixed; left:50%; bottom:max(20px, env(safe-area-inset-bottom)); z-index:2147483646; display:flex; align-items:center; gap:10px; width:max-content; max-width:calc(100vw - 32px); padding:11px 16px; border-radius:999px; border:1px solid rgba(167,139,250,.38); color:#f5f3ff; background:rgba(20,14,38,.92); box-shadow:0 14px 40px rgba(0,0,0,.4), inset 0 1px 0 rgba(255,255,255,.08); backdrop-filter:blur(16px); -webkit-backdrop-filter:blur(16px); font:600 13px/1.4 Inter,system-ui,sans-serif; transform:translate(-50%,12px); opacity:0; transition:opacity .2s ease, transform .2s ease; pointer-events:none; }
        #lx-instructions-toast.is-visible { opacity:1; transform:translate(-50%,0); }
        #lx-instructions-toast .lx-dot { width:8px; height:8px; flex:0 0 auto; border-radius:50%; background:#a78bfa; box-shadow:0 0 10px #a78bfa; }
        #lx-instructions-toast.is-busy .lx-dot { animation:lx-pulse 1s ease-in-out infinite; }
        #lx-instructions-toast.is-success { border-color:rgba(52,211,153,.5); }
        #lx-instructions-toast.is-success .lx-dot { background:#34d399; box-shadow:0 0 10px #34d399; }
        #lx-instructions-toast.is-error { border-color:rgba(248,113,113,.6); }
        #lx-instructions-toast.is-error .lx-dot { background:#f87171; box-shadow:0 0 10px #f87171; }
        @keyframes lx-pulse { 50% { opacity:.35; } }
        @media (prefers-reduced-motion:reduce) { #lx-instructions-toast, #lx-instructions-toast .lx-dot { transition:none; animation:none; } }
      `;
      (document.head || document.documentElement).appendChild(style);
      el = document.createElement("div");
      el.id = "lx-instructions-toast";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      el.innerHTML = '<span class="lx-dot" aria-hidden="true"></span><span class="lx-text"></span>';
      document.body.appendChild(el);
    }
    clearTimeout(toastTimer);
    el.querySelector(".lx-text").textContent = message;
    el.className = "is-visible" + (kind ? " is-" + kind : "");
    if (kind !== "busy") {
      toastTimer = setTimeout(function () { el.classList.remove("is-visible"); }, kind === "error" ? 7000 : 3200);
    }
  }

  /* ---------- page helpers ---------- */
  function isOurUi(element) {
    return !!(element && element.closest && element.closest("#zokys-vx-root, #trivis-vx-root, #lx-instructions-toast, #lx-mode-toast"));
  }

  function isVisible(element) {
    if (!element || !element.isConnected || isOurUi(element)) return false;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = getComputedStyle(element);
    return style.visibility !== "hidden" && style.display !== "none";
  }

  function describe(element) {
    const id = element.id;
    const label = id ? document.querySelector("label[for='" + CSS.escape(id) + "']") : null;
    return [
      element.getAttribute("aria-label"),
      element.getAttribute("placeholder"),
      element.getAttribute("name"),
      element.getAttribute("data-testid"),
      label && label.textContent
    ].filter(Boolean).join(" ").toLowerCase();
  }

  /* Lovable's Instructions box is a plain text box labelled "Personal
   * instructions". Rich chat editors are never used, so a project or
   * dashboard chat box can't be mistaken for it while the page loads. */
  function findField() {
    const boxes = Array.prototype.filter.call(document.querySelectorAll("textarea"), function (el) {
      return isVisible(el) && !el.readOnly && el.getAttribute("aria-hidden") !== "true";
    });
    const named = boxes.find(function (el) { return /instruction/.test(describe(el)); });
    if (named) return named;
    const others = boxes.filter(function (el) { return !/ask lovable|message|chat|prompt/.test(describe(el)); });
    if (others.length !== 1) return null;
    return others[0];
  }

  function readField(field) {
    return field ? (field.value || "") : "";
  }

  function same(a, b) {
    return String(a).replace(/\r\n/g, "\n").trim() === String(b).replace(/\r\n/g, "\n").trim();
  }

  function writeField(field, text) {
    try { field.focus(); } catch (_) {}
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");
    if (setter && setter.set) setter.set.call(field, text);
    else field.value = text;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
    if (same(readField(field), text)) return true;
    /* Last resort: type it in like a paste. */
    try {
      field.select();
      document.execCommand("insertText", false, text);
    } catch (_) {}
    return same(readField(field), text);
  }

  function buttonLabel(button) {
    return [button.textContent, button.getAttribute("aria-label"), button.getAttribute("title")]
      .filter(Boolean).map(function (v) { return v.replace(/\s+/g, " ").trim(); });
  }

  function isUpdateButton(button) {
    return buttonLabel(button).some(function (label) {
      return /^(update|save|save changes|update instructions|save instructions)$/i.test(label);
    });
  }

  function isEnabled(button) {
    return !!button && !button.disabled && button.getAttribute("aria-disabled") !== "true";
  }

  /* Older layouts had an Update button; the current one saves by itself. */
  function findUpdateButton(field) {
    let scope = field;
    for (let depth = 0; scope && depth < 8; depth += 1, scope = scope.parentElement) {
      const buttons = scope.querySelectorAll ? scope.querySelectorAll("button, [role='button']") : [];
      for (const button of buttons) {
        if (isVisible(button) && isUpdateButton(button)) return button;
      }
    }
    return null;
  }

  async function waitFor(check, timeoutMs, stepMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = check();
      if (value) return value;
      await sleep(stepMs || 150);
    }
    return null;
  }

  /* Wait until saved instructions finish loading so they don't overwrite ours. */
  async function waitForStableField() {
    let field = findField();
    let last = readField(field);
    let stableSince = Date.now();
    const deadline = Date.now() + 8000;
    await sleep(500);
    while (Date.now() < deadline) {
      const now = findField();
      if (!now || now.disabled || now.getAttribute("aria-busy") === "true" || now !== field) {
        field = now;
        last = readField(now);
        stableSince = Date.now();
      } else {
        const value = readField(now);
        if (value !== last) { last = value; stableSince = Date.now(); }
        else if (Date.now() - stableSince >= 800) return now;
      }
      await sleep(120);
    }
    return field && !field.disabled ? field : null;
  }

  /* The text Lovable shows right under the box ("… saved" / "… couldn't be saved"). */
  function statusNear(field) {
    let scope = field && field.parentElement;
    for (let depth = 0; scope && depth < 6; depth += 1, scope = scope.parentElement) {
      const text = Array.prototype.filter.call(scope.querySelectorAll("p, span, div[role='alert'], [role='status'], [role='alert']"), function (node) {
        return !isOurUi(node) && !node.contains(field) && node.children.length <= 2 && isVisible(node);
      }).map(function (node) { return (node.textContent || "").replace(/\s+/g, " ").trim(); }).join(" | ");
      if (/couldn.t be saved|could not be saved|failed to save|max [\d,.]+ characters/i.test(text)) return "error";
      if (/(^|\W)saved(\W|$)/i.test(text.replace(/couldn.t be saved|unsaved/gi, ""))) return "saved";
    }
    return "";
  }

  function pageSaysSaved() {
    const nodes = document.querySelectorAll("[role='status'], [data-sonner-toast], li[data-type], .toast");
    return Array.prototype.some.call(nodes, function (node) {
      return !isOurUi(node) && /(updated|saved)/i.test(node.textContent || "") && !/couldn.t|failed/i.test(node.textContent || "");
    });
  }

  function pageError() {
    const nodes = document.querySelectorAll("[role='alert'], [data-sonner-toast][data-type='error'], li[data-type='error']");
    return Array.prototype.find.call(nodes, function (node) {
      return !isOurUi(node) && /(error|failed|could not|couldn.t|too long|limit)/i.test(node.textContent || "");
    }) || null;
  }

  function finish(request, ok, extra) {
    try { chrome.storage.local.remove(PENDING_KEY); } catch (_) {}
    try {
      chrome.runtime.sendMessage(Object.assign({
        type: "LX_INSTRUCTIONS_RESULT",
        ok: ok,
        returnTabId: request.returnTabId
      }, extra || {}), function () { void chrome.runtime.lastError; });
    } catch (_) {}
  }

  /* Write, then confirm the box still holds our text a moment later. Lovable
   * can swap the box (e.g. when the workspace loads), so look it up again. */
  async function writeAndConfirm(text) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const field = attempt === 0 ? findField() : await waitForStableField();
      if (!field || field.disabled) { await sleep(600); continue; }
      writeField(field, text);
      await sleep(450);
      const current = findField();
      if (current && same(readField(current), text)) return current;
    }
    return null;
  }

  async function applyRequest(request) {
    toast("Adding your Master Prompt to Instructions…", "busy");

    const first = await waitFor(function () {
      const el = findField();
      return el && !el.disabled ? el : null;
    }, 25000, 200);
    if (!first) {
      if (!onInstructionsPage()) return; /* sent away (e.g. to sign in) — keep the request */
      toast("Couldn't find the Instructions box. Make sure you're signed in, then try again.", "error");
      finish(request, false, { reason: "field_not_found" });
      return;
    }

    const stable = await waitForStableField();
    if (stable && same(readField(stable), request.text)) {
      toast("Your Instructions already match the Master Prompt.", "success");
      finish(request, true, { unchanged: true });
      return;
    }

    const field = await writeAndConfirm(request.text);
    if (!field) {
      toast("The Master Prompt couldn't be added to the Instructions box. Tap the box once, then try again.", "error");
      finish(request, false, { reason: "write_failed" });
      return;
    }

    if (request.autoSave === false) {
      toast("Master Prompt added. Save it on this page.", "success");
      finish(request, true, { saved: false });
      return;
    }

    /* Lovable saves this box by itself shortly after typing stops, and right
     * away when the box loses focus. Older layouts used an Update button. */
    const writtenAt = Date.now();
    let sawUnsaved = statusNear(field) !== "saved";
    try { field.blur(); } catch (_) {}
    const button = findUpdateButton(field);
    if (isEnabled(button)) button.click();

    const outcome = await waitFor(function () {
      const box = findField() || field;
      if (!same(readField(box), request.text)) return { ok: false, message: "the text changed before it was saved" };
      const near = statusNear(box);
      if (near === "error") return { ok: false, message: "Lovable couldn't save it" };
      const error = pageError();
      if (error) return { ok: false, message: (error.textContent || "").trim().slice(0, 120) };
      if (near !== "saved") sawUnsaved = true;
      if ((near === "saved" || pageSaysSaved()) && (sawUnsaved || Date.now() - writtenAt > 2500)) return { ok: true };
      return null;
    }, 15000, 150);

    if (outcome && !outcome.ok) {
      toast("Your Instructions weren't saved: " + outcome.message + ". Please try again.", "error");
      finish(request, false, { reason: "save_rejected" });
      return;
    }
    if (!outcome) {
      /* No saved notice seen, but our text is in the box and nothing failed. */
      const box = findField();
      const kept = box && same(readField(box), request.text);
      toast(kept
        ? "Master Prompt added. Lovable saves it by itself — look for “saved” under the box."
        : "Your Instructions weren't saved. Please try again.", kept ? "success" : "error");
      finish(request, !!kept, { saved: !!kept, confirmed: false });
      return;
    }
    toast("Master Prompt saved to your Instructions.", "success");
    finish(request, true, { saved: true });
  }

  function check() {
    if (running || !onInstructionsPage()) return;
    try {
      chrome.storage.local.get([PENDING_KEY], function (stored) {
        const request = stored && stored[PENDING_KEY];
        if (!request || running || !onInstructionsPage()) return;
        if (!isCurrent(request)) {
          chrome.storage.local.remove(PENDING_KEY);
          return;
        }
        running = true;
        (async function () {
          if (!window.LXLicense || !await window.LXLicense.requireActive()) { finish(request, false, { reason: "not_licensed" }); return; }
          await applyRequest(request);
        })().catch(function () {
          toast("Something went wrong while saving your Instructions.", "error");
          finish(request, false, { reason: "unexpected" });
        }).finally(function () { running = false; });
      });
    } catch (_) {}
  }

  check();
  /* Lovable navigates without full reloads, so keep an eye on the address. */
  let lastPath = location.pathname;
  setInterval(function () {
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      check();
    }
  }, 600);
  try {
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area === "local" && changes[PENDING_KEY] && changes[PENDING_KEY].newValue) check();
    });
  } catch (_) {}
})();
