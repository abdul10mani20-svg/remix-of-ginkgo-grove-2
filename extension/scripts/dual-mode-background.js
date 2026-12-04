/* Additive Personal Instructions handler. No pool, auth or relay changes. */
(function () {
  "use strict";
  chrome.runtime.onMessage.addListener(function (message, sender, respond) {
    if (!message || (message.type !== "LX_APPLY_INSTRUCTIONS" && message.type !== "LX_INSTRUCTIONS_RESULT")) return false;
    if (sender.id !== chrome.runtime.id) return false;
    const core = globalThis.LXDualMode;
    if (message.type === "LX_INSTRUCTIONS_RESULT") {
      if (!sender.tab || !/^https:\/\/lovable\.dev\/settings\/personal-instructions(?:[/?#]|$)/.test(sender.url || "")) return false;
      respond({ ok: true });
      return false;
    }
    const check = core.validateInstructionsText(message.text);
    if (!check.ok) { respond({ ok: false, reason: check.reason }); return false; }
    const request = core.createInstructionsRequest(message.text, true);
    if (!request) { respond({ ok: false, reason: "empty" }); return false; }
    chrome.storage.local.set({ lx_pending_instructions: request, lx_master_prompt: request.text }, function () {
      if (chrome.runtime.lastError) { respond({ ok: false }); return; }
      chrome.tabs.query({ url: [core.INSTRUCTIONS_URL + "*"] }, function (tabs) {
        if (chrome.runtime.lastError) { respond({ ok: false }); return; }
        const existing = tabs && tabs[0];
        const done = function () { respond({ ok: !chrome.runtime.lastError }); };
        if (existing && typeof existing.id === "number") chrome.tabs.update(existing.id, { active: true, url: core.INSTRUCTIONS_URL }, done);
        else chrome.tabs.create({ url: core.INSTRUCTIONS_URL, active: true }, done);
      });
    });
    return true;
  });
})();