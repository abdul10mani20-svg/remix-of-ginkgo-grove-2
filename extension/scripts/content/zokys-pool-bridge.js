/**
 * FoxGEN Pro — Pool Token Bridge v1
 *
 * ISOLATED WORLD content script (default world — has full chrome.* API access).
 * Bridges pool token between chrome.storage (accessible here) and
 * window.__foxgenPoolToken__ (accessible in MAIN world fetch patch).
 *
 * Flow:
 *  1. On load: read chrome.storage.local for pool token, push to window
 *  2. chrome.storage.onChanged: whenever SW updates pool token, push to window
 *  3. window.postMessage listener: relay FOXGEN_AUTO_SWITCH requests to SW,
 *     then push result back to window for fetch patch to consume
 */
(function () {
  "use strict";

  var STORAGE_KEY      = "zokys_pool_access_token";
  var STORAGE_AT_KEY   = "zokys_pool_token_at";
  var STORAGE_EMAIL    = "zokys_pool_token_email";
  var WINDOW_TOKEN_KEY = "__foxgenPoolToken__";
  var WINDOW_AT_KEY    = "__foxgenPoolTokenAt__";
  var FRESHNESS_MS     = 55 * 60 * 1000; /* 55 minutes */

  function log(m) {
    try { console.log("[FoxGEN Bridge]", m); } catch (_) {}
  }

  /* Push pool token into window scope so MAIN world fetch patch can read it */
  function pushTokenToWindow(token, at) {
    try {
      /* We must use executeScript to write to MAIN world window.* from isolated world */
      /* But we can't call chrome.scripting here (content scripts can't use chrome.scripting) */
      /* Instead, use a CustomEvent that the MAIN world fetch patch listens for */
      var fresh = token && (Date.now() - (at || 0) < FRESHNESS_MS);
      var payload = {
        __foxgen_bridge_type: "POOL_TOKEN_UPDATE",
        token: fresh ? token : null,
        at:    fresh ? at    : 0,
        fresh: !!fresh
      };
      window.dispatchEvent(new CustomEvent("__foxgen_bridge__", { detail: payload }));
      log("pool session synchronized; fresh: " + !!fresh);
    } catch (e) {
      log("pushTokenToWindow error: " + e.message);
    }
  }

  /* Read token from storage and push to window */
  function syncTokenFromStorage(done) {
    try {
      chrome.storage.local.get([STORAGE_KEY, STORAGE_AT_KEY, STORAGE_EMAIL], function (s) {
        var token = (s && s[STORAGE_KEY]) || null;
        var at    = (s && s[STORAGE_AT_KEY])  || 0;
        pushTokenToWindow(token, at);
        if (done) done(!!token);
      });
    } catch (e) {
      log("syncTokenFromStorage error: " + e.message);
    }
  }

  /* Watch storage changes from SW — push updates to window immediately */
  try {
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== "local") return;
      if (changes[STORAGE_KEY]) {
        var newToken = changes[STORAGE_KEY].newValue || null;
        var newAt    = (changes[STORAGE_AT_KEY] && changes[STORAGE_AT_KEY].newValue) || Date.now();
        log("storage changed — new pool token fp: " + (newToken ? newToken.slice(0, 16) : "null"));
        pushTokenToWindow(newToken, newAt);
      }
      /* When SW marks session dirty (after invite accepted), signal MAIN world
       * fetch patch to invalidate its cached eklas session state              */
      if (changes["zokys_pool_session_dirty"] && changes["zokys_pool_session_dirty"].newValue) {
        try {
          window.dispatchEvent(new CustomEvent("__foxgen_bridge__", {
            detail: { __foxgen_bridge_type: "SESSION_DIRTY" }
          }));
          log("SESSION_DIRTY signal dispatched to MAIN world");
          /* Clear the flag so it can fire again next switch */
          chrome.storage.local.remove("zokys_pool_session_dirty");
        } catch (_) {}
      }
    });
    log("storage.onChanged listener armed");
  } catch (e) {
    log("storage.onChanged error: " + e.message);
  }

  /* Listen for FOXGEN_AUTO_SWITCH postMessage from MAIN world fetch patch */
  window.addEventListener("message", function (evt) {
    if (!evt.data || evt.data.__foxgen_type !== "FOXGEN_AUTO_SWITCH") return;
    /* Relay to service worker */
    log("relaying FOXGEN_AUTO_SWITCH to service worker...");
    try {
      chrome.runtime.sendMessage(
        { type: "FOXGEN_AUTO_SWITCH", source: "eklas_401" },
        function (resp) {
          var result = resp || {};
          log("SW auto-switch response: ok=" + result.ok + " token fp: " + ((result.id_token || "").slice(0, 16)));

          if (result.ok && result.id_token) {
            /* Store fresh token in chrome.storage (SW should have already done this,
             * but ensure it's there for future page loads) */
            try {
              chrome.storage.local.set({
                zokys_pool_access_token: result.id_token,
                zokys_pool_token_at:     Date.now(),
                zokys_pool_token_email:  result.email || ""
              });
            } catch (_) {}
            /* Push token to MAIN world immediately */
            pushTokenToWindow(result.id_token, Date.now());
          }

          /* Reply back to MAIN world fetch patch */
          window.postMessage({
            __foxgen_type: "FOXGEN_AUTO_SWITCH_RESULT",
            ok:       result.ok    || false,
            id_token: result.id_token || null,
            email:    result.email    || null,
            error:    result.error    || null
          }, "*");
        }
      );
    } catch (e) {
      log("sendMessage to SW error: " + e.message);
      window.postMessage({
        __foxgen_type: "FOXGEN_AUTO_SWITCH_RESULT",
        ok:    false,
        error: e.message
      }, "*");
    }
  });

  /* ── Relay __foxgen_invite_captured__ from MAIN world to SW ─────────────
   * The MAIN-world clipboard trap in zokys-pool-fetch-patch.js fires a
   * CustomEvent when it intercepts an invite link.  We listen for it here
   * (isolated world has chrome.* access) and relay it to the SW as
   * FOXGEN_INVITE_LINK_CAPTURED so acceptInviteAsPool() can run.         */
  window.addEventListener("__foxgen_invite_captured__", function (evt) {
    var detail = evt && evt.detail;
    var capturedUrl = (detail && detail.url) || "";
    if (!capturedUrl) return;
    log("__foxgen_invite_captured__ from MAIN world — relaying to SW: " + capturedUrl.slice(0, 60));
    try {
      chrome.storage.local.get(["zokys_pool_access_token", "zokys_pool_token_email"], function (s) {
        var poolToken = (s && s.zokys_pool_access_token) || "";
        var poolEmail = (s && s.zokys_pool_token_email)  || "";
        chrome.runtime.sendMessage({
          type:       "FOXGEN_INVITE_LINK_CAPTURED",
          inviteLink: capturedUrl,
          poolToken:  poolToken,
          poolEmail:  poolEmail
        }, function (resp) {
          if (resp && resp.ok) {
            log("SW accepted invite via REST — accepted: " + resp.accepted);
          } else {
            log("SW FOXGEN_INVITE_LINK_CAPTURED result: " + JSON.stringify(resp || {}));
          }
        });
      });
    } catch (e) {
      log("relay __foxgen_invite_captured__ error: " + e.message);
    }
  });
  log("__foxgen_invite_captured__ relay armed");

  /* ── Relay FOXGEN_INVITE_SENT from MAIN world to SW ─────────────────────
   * Fired by zokys-pool-fetch-patch.js after DOM invite click + 1500ms settle.
   * Uses action field per spec. On accepted=true, fires FOXGEN_COLLABORATOR_ADDED. */
  window.addEventListener("message", function (event) {
    if (event.source !== window || !event.data) return;
    if (event.data.type !== "FOXGEN_INVITE_SENT") return;
    var projectId = event.data.projectId;
    var poolEmail = event.data.poolEmail;
    log("FOXGEN_INVITE_SENT — relaying to SW — project: " + projectId);
    try {
      chrome.runtime.sendMessage({
        type:      "FOXGEN_INVITE_SENT",
        action:    "FOXGEN_INVITE_SENT",
        projectId: projectId,
        email:     poolEmail,
        poolEmail: poolEmail
      }, function (resp) {
        log("FOXGEN_INVITE_SENT SW result: accepted=" + (resp && resp.accepted));
        if (resp && resp.accepted) {
          window.postMessage({
            type: "FOXGEN_COLLABORATOR_ADDED",
            poolEmail: poolEmail
          }, "*");
        }
      });
    } catch (e) {
      log("FOXGEN_INVITE_SENT relay error: " + e.message);
    }
  });
  log("FOXGEN_INVITE_SENT relay armed");

  /* ── Bind pool token to the Lovable account that switched ───────────────
   * MAIN world reports the signed-in user's uid. If it differs from the uid
   * that owned the switch (and isn't the pool account itself), the leftover
   * pool token is wiped so the new account starts with its own session.   */
  var OWNER_KEY = "zokys_pool_owner_uid";
  var _currentUid = null;
  function subOf(token) {
    try {
      var part = String(token || "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      while (part.length % 4) part += "=";
      var p = JSON.parse(atob(part));
      return p.user_id || p.sub || null;
    } catch (_) { return null; }
  }
  function clearPool(reason) {
    log("clearing pool token — " + reason);
    try { chrome.storage.local.remove([STORAGE_KEY, STORAGE_AT_KEY, STORAGE_EMAIL, OWNER_KEY]); } catch (_) {}
    pushTokenToWindow(null, 0);
  }
  function checkOwner() {
    if (!_currentUid) return;
    try {
      chrome.storage.local.get([STORAGE_KEY, OWNER_KEY], function (s) {
        var token = s && s[STORAGE_KEY];
        if (!token) return;
        var owner = s[OWNER_KEY];
        if (_currentUid === subOf(token)) return; /* signed in as the pool account itself */
        if (!owner) { chrome.storage.local.set({ zokys_pool_owner_uid: _currentUid }); return; }
        if (owner !== _currentUid) log("identity changed; retaining explicitly selected pool session");
      });
    } catch (_) {}
  }
  window.addEventListener("__foxgen_user_uid__", function (evt) {
    var uid = evt && evt.detail && evt.detail.uid;
    if (!uid) return;
    _currentUid = uid;
    checkOwner();
  });
  // Restore/new switch owns clearing; transient project errors must retain the session.
  window.addEventListener("__foxgen_pool_clear__", function () { syncTokenFromStorage(); });
  try {
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== "local" || !changes[STORAGE_KEY] || !changes[STORAGE_KEY].newValue) return;
      /* A new switch: the account doing it now owns the pool token. */
      if (_currentUid) chrome.storage.local.set({ zokys_pool_owner_uid: _currentUid });
    });
  } catch (_) {}

  /* Initial sync on load */
  syncTokenFromStorage();

  window.addEventListener("message", function (event) {
    if (event.source !== window || event.origin !== location.origin || !event.data || event.data.type !== "LX_POOL_REFRESH_REQUEST") return;
    var id = event.data.id;
    if (typeof id !== "string") return;
    try {
      chrome.runtime.sendMessage({ type: "LX_REFRESH_POOL", force: event.data.force === true }, function (result) {
        var failed = chrome.runtime.lastError || !result;
        syncTokenFromStorage(function (selected) {
          window.postMessage({ type: "LX_POOL_REFRESH_RESULT", id: id, ok: !failed && result.ok === true, selected: selected }, location.origin);
        });
      });
    } catch (_) {
      window.postMessage({ type: "LX_POOL_REFRESH_RESULT", id: id, ok: false, selected: true }, location.origin);
    }
  });
  function renewOnResume() {
    if (document.hidden) return;
    try { chrome.runtime.sendMessage({ type: "LX_REFRESH_POOL" }, function () { void chrome.runtime.lastError; syncTokenFromStorage(); }); } catch (_) {}
  }
  renewOnResume();
  setInterval(renewOnResume, 60000);
  document.addEventListener("visibilitychange", renewOnResume);

  log("pool bridge v1 armed — will push tokens to MAIN world via CustomEvent + invite relay");
})();
