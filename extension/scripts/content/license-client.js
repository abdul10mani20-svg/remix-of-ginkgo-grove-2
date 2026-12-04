/* MAIN-world requester only. Chrome loads the storage policy in ISOLATED world. */
(function () {
  "use strict";
  function requireActive() {
    return new Promise(function (resolve) {
      var settled = false;
      var id = crypto.randomUUID();
      var timer = setTimeout(function () { finish(false); }, 8000);
      var retry = setInterval(ask, 150);
      function finish(ok) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearInterval(retry);
        window.removeEventListener("message", receive);
        if (!ok) window.dispatchEvent(new CustomEvent("LX_LICENSE_REQUIRED"));
        resolve(ok === true);
      }
      function receive(event) {
        if (event.source !== window || event.origin !== location.origin) return;
        var message = event.data;
        if (message && message.type === "LX_LICENSE_REPLY" && message.id === id) finish(message.ok === true);
      }
      function ask() {
        window.postMessage({ type: "LX_LICENSE_CHECK", id: id }, location.origin);
      }
      window.addEventListener("message", receive);
      ask();
    });
  }
  window.LXLicense = Object.freeze({ requireActive: requireActive });
})();
