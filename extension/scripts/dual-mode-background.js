/* Additive Personal Instructions handler. No pool, auth or relay changes. */
(function () {
  "use strict";
  const QUOTA_URL = "https://shiny-star-dc3a.abdul10mani20.workers.dev/quota";
  chrome.runtime.onMessage.addListener(function (message, sender, respond) {
    if (!message || (message.type !== "LX_APPLY_INSTRUCTIONS" && message.type !== "LX_INSTRUCTIONS_RESULT" && message.type !== "LX_SWITCH_QUOTA")) return false;
    if (sender.id !== chrome.runtime.id) return false;
    const core = globalThis.LXDualMode;
    if (message.type === "LX_INSTRUCTIONS_RESULT") {
      if (!sender.tab || !/^https:\/\/lovable\.dev\/settings\/personal-instructions(?:[/?#]|$)/.test(sender.url || "")) return false;
      respond({ ok: true });
      /* Saved: bring the user back to the project tab and close this one. */
      if (message.ok) {
        const instructionsTabId = sender.tab.id;
        const back = Number(message.returnTabId);
        const closeTab = function () {
          setTimeout(function () { chrome.tabs.remove(instructionsTabId, function () { void chrome.runtime.lastError; }); }, 1500);
        };
        if (Number.isInteger(back) && back !== instructionsTabId) {
          chrome.tabs.update(back, { active: true }, function (tab) {
            if (chrome.runtime.lastError || !tab) return;
            try { chrome.windows.update(tab.windowId, { focused: true }, function () { void chrome.runtime.lastError; }); } catch (_) {}
            closeTab();
          });
        }
      }
      return false;
    }
    if (message.type === "LX_SWITCH_QUOTA") {
      chrome.storage.local.get(["trivis_license_key"], function (r) {
        const key = r && r.trivis_license_key;
        if (!key) { respond({ ok: false, error: "no_license" }); return; }
        fetch(QUOTA_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key: key, license_key: key })
        }).then(function (res) { return res.json(); })
          .then(function (data) { respond({ ok: true, quota: core.normalizeQuota(data) }); })
          .catch(function () { respond({ ok: false, error: "network" }); });
      });
      return true;
    }
    (async function () {
    const state = await chrome.storage.local.get(["trivis_lic_ok", "trivis_license_key", "trivis_lic_expires", "zokys_extension_locked"]);
    if (!globalThis.LXLicensePolicy.active(state)) { respond({ ok: false, reason: "not_licensed" }); return; }
    const check = core.validateInstructionsText(message.text);
    if (!check.ok) { respond({ ok: false, reason: check.reason }); return false; }
    const request = core.createInstructionsRequest(message.text, true);
    if (!request) { respond({ ok: false, reason: "empty" }); return false; }
    if (Number.isInteger(message.returnTabId)) request.returnTabId = message.returnTabId;
    else if (sender.tab && Number.isInteger(sender.tab.id) && !/\/settings\/personal-instructions/.test(sender.url || "")) request.returnTabId = sender.tab.id;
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
    })().catch(function () { respond({ ok: false }); });
    return true;
  });
})();