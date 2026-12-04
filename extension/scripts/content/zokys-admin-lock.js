/**
 * FoxGEN Pro Admin Global Lock — full lock until admin turns switch OFF
 * (Separate from OTA force-update download screen)
 */
(function () {
  "use strict";
  if (window.__zokysAdminLockUI1__) return;
  window.__zokysAdminLockUI1__ = true;
  if (!/lovable\.dev/i.test(location.hostname || "")) return;

  var ROOT_ID = "zokys-admin-lock";

  function removeUi() {
    var el = document.getElementById(ROOT_ID);
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  function showUi(message) {
    removeUi();
    var root = document.createElement("div");
    root.id = ROOT_ID;
    root.innerHTML =
      '<style>' +
      '#' + ROOT_ID + '{position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;' +
      'padding:20px;font-family:Inter,-apple-system,BlinkMacSystemFont,system-ui,sans-serif;' +
      'background:radial-gradient(ellipse at 30% 20%,color-mix(in oklab, var(--lxp-elevated) 35%, transparent),transparent 50%),' +
      'radial-gradient(ellipse at 70% 80%,color-mix(in oklab, var(--lxp-elevated) 40%, transparent),transparent 45%),color-mix(in oklab, var(--lxp-background) 94%, transparent);' +
      'backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);}' +
      '#' + ROOT_ID + ' .card{position:relative;width:min(380px,94vw);padding:32px 26px 26px;border-radius:26px;text-align:center;' +
      'background:linear-gradient(165deg,color-mix(in oklab, var(--lxp-background) 98%, transparent),color-mix(in oklab, var(--lxp-background) 98%, transparent));' +
      'border:1px solid color-mix(in oklab, var(--lxp-highlight) 28%, transparent);box-shadow:0 0 0 1px color-mix(in oklab, var(--lxp-text) 4%, transparent),0 28px 70px color-mix(in oklab, var(--lxp-background) 60%, transparent),0 0 60px color-mix(in oklab, var(--lxp-primary) 12%, transparent);' +
      'overflow:hidden;animation:zkLockIn .45s cubic-bezier(.22,1,.36,1) both;}' +
      '@keyframes zkLockIn{from{opacity:0;transform:translateY(16px) scale(.96)}to{opacity:1;transform:none}}' +
      '#' + ROOT_ID + ' .card:before{content:"";position:absolute;inset:-40% -20% auto;height:70%;' +
      'background:radial-gradient(circle,color-mix(in oklab, var(--lxp-primary) 20%, transparent),transparent 65%);pointer-events:none;}' +
      '#' + ROOT_ID + ' .orb{position:absolute;border-radius:50%;filter:blur(30px);opacity:.5;pointer-events:none;}' +
      '#' + ROOT_ID + ' .orb.a{width:120px;height:120px;top:-30px;right:-20px;background:color-mix(in oklab, var(--lxp-primary) 35%, transparent);}' +
      '#' + ROOT_ID + ' .orb.b{width:90px;height:90px;bottom:10px;left:-20px;background:color-mix(in oklab, var(--lxp-primary) 25%, transparent);}' +
      '#' + ROOT_ID + ' .icon-wrap{position:relative;width:72px;height:72px;margin:0 auto 16px;border-radius:22px;' +
      'display:flex;align-items:center;justify-content:center;font-size:32px;' +
      'background:linear-gradient(145deg,color-mix(in oklab, var(--lxp-elevated) 50%, transparent),color-mix(in oklab, var(--lxp-elevated) 45%, transparent));' +
      'border:1px solid color-mix(in oklab, var(--lxp-highlight) 30%, transparent);box-shadow:0 12px 32px color-mix(in oklab, var(--lxp-elevated) 35%, transparent);' +
      'animation:zkPulse 2.2s ease-in-out infinite;}' +
      '@keyframes zkPulse{0%,100%{box-shadow:0 12px 32px color-mix(in oklab, var(--lxp-elevated) 35%, transparent)}50%{box-shadow:0 12px 40px color-mix(in oklab, var(--lxp-primary) 45%, transparent)}}' +
      '#' + ROOT_ID + ' .badge{display:inline-flex;align-items:center;gap:6px;padding:5px 12px;border-radius:999px;margin-bottom:12px;' +
      'font-size:10px;font-weight:800;letter-spacing:.16em;text-transform:uppercase;' +
      'color:var(--lxp-text);background:color-mix(in oklab, var(--lxp-elevated) 35%, transparent);border:1px solid color-mix(in oklab, var(--lxp-highlight) 35%, transparent);}' +
      '#' + ROOT_ID + ' h2{position:relative;margin:0 0 10px;font-size:24px;font-weight:900;letter-spacing:.08em;' +
      'background:linear-gradient(100deg,var(--lxp-text),var(--lxp-text),var(--lxp-highlight));-webkit-background-clip:text;-webkit-text-fill-color:transparent;}' +
      '#' + ROOT_ID + ' .msg{position:relative;margin:0 0 18px;font-size:13px;line-height:1.55;color:color-mix(in oklab, var(--lxp-text) 82%, transparent);font-weight:600;}' +
      '#' + ROOT_ID + ' .hint{position:relative;font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:color-mix(in oklab, var(--lxp-highlight) 45%, transparent);margin-bottom:18px;}' +
      '#' + ROOT_ID + ' .btn{position:relative;border:none;cursor:pointer;padding:12px 22px;border-radius:14px;font-weight:800;font-size:12px;' +
      'letter-spacing:.1em;text-transform:uppercase;color:var(--lxp-text);' +
      'background:linear-gradient(135deg,var(--lxp-elevated),var(--lxp-primary));box-shadow:0 10px 28px color-mix(in oklab, var(--lxp-elevated) 35%, transparent);}' +
      '#' + ROOT_ID + ' .btn:active{transform:scale(.98);}' +
      '#' + ROOT_ID + ' .foot{margin-top:16px;font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:color-mix(in oklab, var(--lxp-primary) 40%, transparent);}' +
      '</style>' +
      '<div class="card">' +
      '<div class="orb a"></div><div class="orb b"></div>' +
      '<div class="icon-wrap">🔒</div>' +
      '<div class="badge">ADMIN LOCK</div>' +
      '<h2>EXTENSION LOCKED</h2>' +
      '<p class="msg"></p>' +
      '<div class="hint">Wait for admin to unlock · features paused</div>' +
      '<button type="button" class="btn" id="zokys-admin-lock-ok">Understood</button>' +
      '<div class="foot">LovableXPro · Remote Control</div>' +
      '</div>';

    root.querySelector(".msg").textContent =
      message || "Admin has locked all extensions. Everything stays paused until the lock switch is turned OFF.";
    document.documentElement.appendChild(root);
    var btn = root.querySelector("#zokys-admin-lock-ok");
    if (btn) {
      btn.onclick = function () {
        /* Dismiss visual only — lock state remains; UI returns on refresh/poll */
        removeUi();
        setTimeout(refresh, 4000);
      };
    }
  }

  function refresh() {
    try {
      chrome.storage.local.get(
        ["zokys_extension_locked", "zokys_lock_message", "zokys_ota_force", "zokys_admin_lock"],
        function (s) {
          var ota = !!(s && s.zokys_ota_force === true);
          /* OTA screen owns the UI when force update is on */
          if (ota) {
            removeUi();
            return;
          }
          var locked = !!(s && (s.zokys_extension_locked === true || s.zokys_admin_lock === true));
          if (locked) {
            showUi(s.zokys_lock_message || "");
          } else {
            removeUi();
          }
        }
      );
    } catch (_) {}
  }

  refresh();
  setTimeout(refresh, 600);
  setTimeout(refresh, 2000);
  setTimeout(refresh, 5000);

  try {
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== "local") return;
      if (
        changes.zokys_extension_locked ||
        changes.zokys_lock_message ||
        changes.zokys_ota_force ||
        changes.zokys_admin_lock
      ) {
        refresh();
      }
    });
  } catch (_) {}

  try {
    chrome.runtime.onMessage.addListener(function (msg) {
      if (!msg) return;
      if (msg.type === "FOXGEN_LOCK_STATE") {
        if (msg.locked && !msg.ota) {
          /* check ota flag before show */
          chrome.storage.local.get(["zokys_ota_force"], function (s) {
            if (s && s.zokys_ota_force) return;
            showUi(msg.message || "");
          });
        } else if (!msg.locked) {
          removeUi();
        }
      }
    });
  } catch (_) {}
})();
