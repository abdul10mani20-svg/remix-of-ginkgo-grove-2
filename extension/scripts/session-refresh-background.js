/* Additive renewal only: never selects accounts or consumes a switch. */
(function () {
  "use strict";
  var pending = null;
  var keys = ["zokys_pool_access_token", "zokys_pool_refresh_token", "zokys_pool_token_at", "zokys_pool_token_email", "trivis_lic_ok", "trivis_license_key", "trivis_lic_expires", "zokys_extension_locked"];
  async function renew(force, job) {
    var s = await chrome.storage.local.get(keys);
    if (!globalThis.LXLicensePolicy.active(s)) return { ok: false, selected: !!s.zokys_pool_access_token };
    if (!s.zokys_pool_access_token) return { ok: true, selected: false };
    if (!force && Date.now() - (s.zokys_pool_token_at || 0) < 50 * 60 * 1000) return { ok: true, selected: true };
    if (!s.zokys_pool_refresh_token) return { ok: false, selected: true };
    job.refreshing = true;
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 10000);
    try {
      var res = await fetch("https://shiny-star-dc3a.abdul10mani20.workers.dev/refresh", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: ctrl.signal,
        body: JSON.stringify({ refresh_token: s.zokys_pool_refresh_token })
      });
      var data = await res.json();
      if (!res.ok || !data || data.ok !== true || !data.id_token) return { ok: false, selected: true };
      var current = await chrome.storage.local.get(keys);
      // A restore or new switch while the request was in flight wins.
      if (current.zokys_pool_access_token !== s.zokys_pool_access_token || current.zokys_pool_token_email !== s.zokys_pool_token_email || !globalThis.LXLicensePolicy.active(current)) return { ok: false, selected: !!current.zokys_pool_access_token };
      await chrome.storage.local.set({
        zokys_pool_access_token: data.id_token,
        zokys_pool_refresh_token: data.refresh_token || s.zokys_pool_refresh_token,
        zokys_pool_token_at: Date.now(),
        zokys_pool_token_expiry: data.expires_at || Math.floor(Date.now() / 1000) + 3600,
        zokys_pool_session_dirty: true
      });
      return { ok: true, selected: true };
    } catch (_) { return { ok: false, selected: true }; }
    finally { clearTimeout(timer); }
  }
  function request(force) {
    if (pending) {
      var current = pending;
      return force ? current.promise.then(function (result) { return current.refreshing ? result : request(true); }) : current.promise;
    }
    var job = { refreshing: false, promise: null };
    pending = job;
    job.promise = renew(force, job).catch(function () { return { ok: false, selected: true }; }).finally(function () { if (pending === job) pending = null; });
    return job.promise;
  }
  globalThis.LXPoolSession = Object.freeze({ refresh: request });
  chrome.runtime.onMessage.addListener(function (message, sender, reply) {
    if (!message || message.type !== "LX_REFRESH_POOL") return false;
    if (sender.id !== chrome.runtime.id || !/^https:\/\/(?:[a-z0-9-]+\.)*lovable\.dev\//i.test(sender.url || (sender.tab && sender.tab.url) || "")) return false;
    request(message.force === true).then(reply);
    return true;
  });
})();