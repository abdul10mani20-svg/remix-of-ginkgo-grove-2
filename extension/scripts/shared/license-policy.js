/* Happy Little remains authoritative; switch quota is deliberately irrelevant here. */
(function (root) {
  "use strict";
  function active(state, now) {
    if (!state || !(state.trivis_lic_ok === true || state.trivis_lic_ok === "1") || !String(state.trivis_license_key || "").trim() || state.zokys_extension_locked) return false;
    if (!state.trivis_lic_expires) return true;
    var expiry = Date.parse(state.trivis_lic_expires);
    return Number.isFinite(expiry) && (typeof now === "number" ? now : Date.now()) < expiry;
  }
  root.LXLicensePolicy = Object.freeze({ active: active });
  if (typeof window === "undefined") return;
  var keys = ["trivis_lic_ok", "trivis_license_key", "trivis_lic_expires", "zokys_extension_locked"];
  function denied() {
    window.dispatchEvent(new CustomEvent("LX_LICENSE_REQUIRED"));
    return false;
  }
  function requireActive() {
    return new Promise(function (resolve) {
      var timer = setTimeout(function () { finish(false); }, 8000);
      var id = crypto.randomUUID();
      function finish(ok) {
        clearTimeout(timer);
        window.removeEventListener("message", receive);
        resolve(ok === true ? true : denied());
      }
      function receive(event) {
        if (event.source !== window || event.origin !== location.origin) return;
        var m = event.data;
        if (m && m.type === "LX_LICENSE_REPLY" && m.id === id) finish(m.ok === true);
      }
      try {
        if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
          chrome.storage.local.get(keys, function (s) {
            finish(!chrome.runtime.lastError && active(s));
          });
        } else {
          window.addEventListener("message", receive);
          window.postMessage({ type: "LX_LICENSE_CHECK", id: id }, location.origin);
        }
      } catch (_) { finish(false); }
    });
  }
  root.LXLicense = Object.freeze({ requireActive: requireActive });
})(globalThis);
