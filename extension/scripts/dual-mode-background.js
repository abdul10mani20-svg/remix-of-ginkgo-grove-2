/* Additive Personal Instructions handler. No pool, auth or relay changes. */
(function () {
  "use strict";
  const QUOTA_URL = "https://shiny-star-dc3a.abdul10mani20.workers.dev/quota";
  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area !== "local" || !changes.zokys_pool_access_token || !changes.zokys_pool_access_token.newValue) return;
    chrome.storage.local.get(["trivis_license_key", "zokys_switch_at", "lx_switch_history"], function (s) {
      const previous = s.lx_switch_history;
      const sameLicense = previous && previous.licenseKey === s.trivis_license_key;
      const at = Number(s.zokys_switch_at);
      if (!s.trivis_license_key || !at || (sameLicense && previous.lastSwitchAt >= at)) return;
      const used = sameLicense && previous.usedAt ? previous.usedAt.slice() : [];
      used.push(at);
      const next = Object.assign({}, sameLicense ? previous : {}, { licenseKey: s.trivis_license_key, lastSwitchAt: at, usedAt: used.filter(function (t) { return t + globalThis.LXDualMode.SWITCH_WINDOW_MS > Date.now(); }) });
      if (next.quota && at > (next.fetchedAt || 0)) {
        next.quota = globalThis.LXDualMode.quotaAt(next.quota, Date.now());
        if (next.quota.remaining !== null) next.quota.remaining = Math.max(0, next.quota.remaining - 1);
        next.quota.resets.push(at + globalThis.LXDualMode.SWITCH_WINDOW_MS);
        next.quota.resets.sort(function (a, b) { return a - b; });
        next.quota.nextResetAt = next.quota.resets[0] || null;
      }
      chrome.storage.local.set({ lx_switch_history: next });
    });
  });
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
        Promise.resolve().then(function () { return deviceId(); }).then(function (device) { return fetch(QUOTA_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key: key, license_key: key, device_id: device, deviceId: device })
        }); }).then(function (res) { return res.json().then(function (data) { return { status: res.status, data: data }; }); })
          .then(function (result) {
            const quota = core.normalizeQuota(result.data);
            if (!quota.valid || (result.status !== 429 && result.status >= 400)) { respond({ ok: false, error: "quota_unavailable" }); return; }
            chrome.storage.local.get(["trivis_license_key", "lx_switch_history"], function (latest) {
              if (!latest || latest.trivis_license_key !== key) { respond({ ok: false, error: "license_changed" }); return; }
              const previous = latest.lx_switch_history && latest.lx_switch_history.licenseKey === key ? latest.lx_switch_history : {};
              if (!quota.resets.length && previous.usedAt && quota.limit !== null && quota.remaining !== null) {
                const usedCount = Math.max(0, quota.limit - quota.remaining);
                quota.resets = usedCount ? previous.usedAt.map(function (t) { return t + core.SWITCH_WINDOW_MS; }).filter(function (t) { return t > Date.now(); }).sort(function (a, b) { return a - b; }).slice(-usedCount) : [];
                quota.nextResetAt = quota.nextResetAt || quota.resets[0] || null;
              }
              chrome.storage.local.set({ lx_switch_history: Object.assign({}, previous, { licenseKey: key, quota: quota, fetchedAt: Date.now() }) });
              respond({ ok: true, quota: quota });
            });
          })
          .catch(function () {
            chrome.storage.local.get(["lx_switch_history"], function (s) {
              const cached = s && s.lx_switch_history;
              respond(cached && cached.quota && cached.licenseKey === key ? { ok: true, cached: true, quota: cached.quota } : { ok: false, error: "network" });
            });
          });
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