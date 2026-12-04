/* Read only the existing Happy Little state; never expose keys to the page. */
(function () {
  "use strict";
  if (window.__lxLicenseBridge__) return;
  window.__lxLicenseBridge__ = true;
  window.addEventListener("message", function (event) {
    if (event.source !== window || event.origin !== location.origin) return;
    var m = event.data;
    if (!m || m.type !== "LX_LICENSE_CHECK" || typeof m.id !== "string" || m.id.length > 100) return;
    chrome.storage.local.get(["trivis_lic_ok", "trivis_license_key", "trivis_lic_expires", "zokys_extension_locked"], function (s) {
      var ok = !chrome.runtime.lastError && globalThis.LXLicensePolicy.active(s);
      window.postMessage({ type: "LX_LICENSE_REPLY", id: m.id, ok: ok }, location.origin);
      if (!ok) window.dispatchEvent(new CustomEvent("LX_LICENSE_REQUIRED"));
    });
  });
})();
