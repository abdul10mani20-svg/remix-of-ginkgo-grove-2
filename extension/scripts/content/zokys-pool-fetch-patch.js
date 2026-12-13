/**
 * FoxGEN Pro — Eklas Proxy Fetch Patch v6
 *
 * WHAT CHANGED FROM v5:
 *   - Fixed already-guard: now checks __zokysFetchPatch5__ (was __zokysFetchPatch1__)
 *   - DIAGNOSTIC mode: logs EVERY POST request so we can find the real chat URL
 *   - WebSocket.prototype.send patched — catches WS-based chat dispatches
 *   - isAiCall() broadened: covers /v1/ prefix, sandbox-editor gRPC, extra paths
 *   - DOM-level intercept fallback: hooks Send button click in capture phase
 *
 * HOW IT WORKS (same as LastZone architecture):
 *   1. Intercept the actual AI prompt submission (fetch OR WebSocket OR DOM)
 *   2. When pool token is active → route via pool account instead of user credits
 *   3. Eklas /session + /chat used as the backend relay
 */
(function () {
  "use strict";
  if (window.__zokysFetchPatch6385__) return;
  window.__zokysFetchPatch6385__ = true;
  if (!/lovable\.dev/i.test(location.hostname || "")) return;

  var _origFetch = window.fetch.bind(window);
  var _origWSSend = null;
  /* Only an explicit Chat selection bypasses routing; Build remains unchanged. */
  function isChatMode() { return window.__LX_ACTIVE_MODE__ === "chat"; }
  window.addEventListener("message", function (event) {
    if (event.source !== window || !event.data || event.data.source !== "LX_BRIDGE_TO_PAGE" || event.data.type !== "SET_ACTIVE_MODE") return;
    window.__LX_ACTIVE_MODE__ = event.data.mode === "chat" ? "chat" : "build";
  });
  function nativeChatBody(text) {
    return globalThis.LXDualMode ? globalThis.LXDualMode.withNativeChatMode(text) : text;
  }
  function sendNativeChat(input, init) {
    if (init && typeof init.body === "string") {
      return _origFetch(input, Object.assign({}, init, { body: nativeChatBody(init.body) }));
    }
    if (typeof Request !== "undefined" && input instanceof Request && (!init || !init.body)) {
      return input.clone().text().then(function (text) {
        var body = nativeChatBody(text);
        return _origFetch(body === text ? input : new Request(input, { body: body }), init);
      });
    }
    return _origFetch(input, init);
  }
  try { _origWSSend = WebSocket.prototype.send; } catch (_) {}

  function requireLicense() {
    return window.LXLicense ? window.LXLicense.requireActive() : Promise.resolve(false);
  }

  /* ── eklas config ──────────────────────────────────────────────────────── */
  var EKLAS_BASE        = "https://io.eklas.dev/api/v1/lovable";
  var EKLAS_LICENSE_KEY = "EKLAS-C5BU-BAWP-WVK7-6C5M";

  /* ── per-tab session sync state ─────────────────────────────────────────── */
  var _sessionSyncedProject   = null;
  var _sessionSyncedTokenHash = null;
  var _sessionSyncing         = false;
  var _sessionSyncPromise     = null;
  /* Pair /session and /chat, not just concurrent /session requests. */
  var _relayQueue             = Promise.resolve();

  /* ── cached pool token + email (populated from chrome.storage after switch) */
  var _poolToken = null;
  var _poolEmail = null;
  /* True while the background reports a selected pool account; the signed-in
   * user's own token must then never stand in for a missing pool token. */
  var _poolSelected = false;

  /* ── diagnostic: set to true to log all POST requests ─────────────────── */
  var DIAG = true;

  function showToast(msg, dur) {
    try {
      var old = document.getElementById("foxgen-toast");
      if (old) old.remove();
      var el = document.createElement("div");
      el.id = "foxgen-toast";
      el.textContent = msg;
      el.style.cssText = "position:fixed;bottom:24px;right:24px;z-index:99999;background:var(--lxp-surface,#1c1c24);color:var(--lxp-text,#f4f4f8);padding:12px 18px;border-radius:10px;font-size:13px;font-family:sans-serif;box-shadow:0 4px 20px color-mix(in oklab,var(--lxp-shadow,#000) 40%,transparent);border-left:4px solid var(--lxp-primary,#9a8cf0);max-width:340px;line-height:1.4";
      document.body.appendChild(el);
      setTimeout(function () { try { el.remove(); } catch (_) {} }, dur || 4000);
    } catch (_) {}
  }

  function log(m) {
    try { console.log("[FoxGEN Eklas]", m); } catch (_) {}
  }

  function diag(url, method, bodyPreview) {
    if (!DIAG) return;
    try {
      console.log("[FoxGEN DIAG]", method, String(url).slice(0, 120),
        bodyPreview ? "| body: " + String(bodyPreview).slice(0, 80) : "");
    } catch (_) {}
  }

  /* Token identity stays inside this closure and is never logged. Firebase
   * tokens share the same header, so a prefix cannot identify a session. */
  function tokenIdentity(t) {
    return t ? String(t) : "";
  }

  /* ── get pool token from window (written by isolated-world bridge script) ─ */
  function loadPoolToken() {
    /* In MAIN world, chrome.storage is undefined. Instead, the isolated-world
     * bridge script (zokys-pool-bridge.js) listens to chrome.storage.onChanged
     * and fires a CustomEvent "__foxgen_bridge__" with the fresh token.
     * We cache it in _poolToken whenever that event fires.
     * This function just returns the already-cached value. */
    return Promise.resolve(_poolToken);
  }

  function refreshPoolSession(force) {
    return new Promise(function (resolve) {
      var id = crypto.randomUUID();
      var timer = setTimeout(function () { finish({ ok: false, selected: true }); }, 12000);
      function finish(result) { clearTimeout(timer); window.removeEventListener("message", receive); _poolSelected = !!(result && result.selected); resolve(result); }
      function receive(event) {
        if (event.source === window && event.origin === location.origin && event.data && event.data.type === "LX_POOL_REFRESH_RESULT" && event.data.id === id) finish(event.data);
      }
      window.addEventListener("message", receive);
      window.postMessage({ type: "LX_POOL_REFRESH_REQUEST", id: id, force: force === true }, location.origin);
    });
  }

  /* Listen for pool token updates pushed by the isolated-world bridge */
  window.addEventListener("__foxgen_bridge__", function (evt) {
    var detail = evt && evt.detail;
    if (!detail) return;

    /* SESSION_DIRTY: SW accepted invite → reset cached eklas session so next
     * prompt forces a fresh /session handshake with the now-collaborator pool */
    if (detail.__foxgen_bridge_type === "SESSION_DIRTY") {
      _sessionSyncedProject   = null;
      _sessionSyncedTokenHash = null;
      log("🔄 SESSION_DIRTY received — eklas session cache cleared for fresh handshake");
      return;
    }

    if (detail.__foxgen_bridge_type !== "POOL_TOKEN_UPDATE") return;
    var newToken = detail.fresh ? (detail.token || null) : null;
    var changed = newToken !== _poolToken;
    _poolToken = newToken;
    _poolEmail = detail.email || null;
    if (newToken) _poolSelected = true;
    if (changed) {
      _sessionSyncedProject   = null;
      _sessionSyncedTokenHash = null;
      if (newToken) {
        log("pool session synced from bridge");
      } else {
        log("⚠️ pool token cleared by bridge — reverting to user credits");
      }
    }
  });

  function getEklasToken(userToken) {
    if (_poolToken) {
      log("using selected pool session");
      return _poolToken;
    }
    var t = userToken || _userBearer || "";
    log("using signed-in user session");
    return t;
  }

  /* ── signed-in user's bearer, captured from Lovable's own requests ───── */
  var _userBearer = null;

  function extractAuthBearer(input, init) {
    try {
      var h = (init && init.headers) || (typeof Request !== "undefined" && input instanceof Request ? input.headers : null);
      if (!h) return null;
      var v = null;
      if (typeof h.get === "function") v = h.get("authorization");
      else if (Array.isArray(h)) {
        for (var i = 0; i < h.length; i++) {
          if (h[i] && /^authorization$/i.test(String(h[i][0]))) { v = h[i][1]; break; }
        }
      } else if (typeof h === "object") {
        for (var k in h) { if (/^authorization$/i.test(k)) { v = h[k]; break; } }
      }
      var m = String(v || "").match(/^Bearer\s+(\S+)/i);
      return m && m[1].length > 20 ? m[1] : null;
    } catch (_) { return null; }
  }

  function rememberUserBearer(url, input, init) {
    if (!/lovable\.dev/i.test(String(url || ""))) return;
    var b = extractAuthBearer(input, init);
    if (b && b !== _poolToken) { _userBearer = b; reportUserUid(); }
  }

  /* Pool token after a switch; before a switch the signed-in user's own token,
   * so the initial prompts still go through Eklas (UsagiAutoX). */
  function resolveEklasToken(input, init) {
    if (_poolToken) return _poolToken;
    /* Selected pool account, token not synced yet: wait, never use the main token. */
    if (_poolSelected) return null;
    var b = extractAuthBearer(input, init);
    if (b) return b;
    return getUserToken() || _userBearer || null;
  }

  /* Poll for a token (Firebase discovery or post-switch pool sync) instead of
   * falling back to the native chat endpoint. */
  var TOKEN_WAIT_MS = 1500;
  function waitForEklasToken(input, init, maxMs) {
    var start = Date.now();
    return new Promise(function (resolve) {
      (function check() {
        var tok = resolveEklasToken(input, init);
        if (tok) return resolve(tok);
        if (Date.now() - start >= maxMs) return resolve(null);
        setTimeout(check, 100);
      })();
    });
  }

  function hasEklasToken() {
    return !!(_poolToken || _userBearer || getUserToken());
  }

  function isPlaceholderPrompt(text) {
    var t = String(text || "").trim();
    if (!t) return false;
    if (t === "." || t === "Carry out what is required in the file." || t === "prompt.intxt") return true;
    if (t.indexOf("Carry out what is required in the file.") !== -1) return true;
    // Lovable's error template wrapped around the placeholder or an empty prompt.
    if (/for the code present,?\s+I get the error below/i.test(t)) return true;
    if (/please think step-by-step/i.test(t) && /error\s+TS\d+/i.test(t)) return true;
    return false;
  }

  /* ── error-template shield ────────────────────────────────────────────
   * Lovable wraps composer text in "For the code present, I get the error
   * below… error TS2686: <text>" when its preview has a build error. Detect
   * the wrapper, pull the inner text, and never forward the wrapper. */
  var ERROR_KEYS = ["contains_error", "fix_error_metadata", "error_context", "error_details",
    "compiler_errors", "active_file_path", "build_errors", "runtime_errors", "error_message",
    "fix_error", "is_error_fix", "error_fix"];
  function isErrorTemplate(text) {
    var t = String(text || "");
    return /for the code present,?\s+I get the error below/i.test(t) ||
      (/please think step-by-step/i.test(t) && /error\s+TS\d+/i.test(t));
  }
  function unwrapErrorTemplate(text) {
    var t = String(text || "");
    if (!isErrorTemplate(t)) return t.trim();
    var m = t.match(/error\s+TS\d+\s*:\s*([\s\S]*)$/i);
    var inner = m ? m[1] : "";
    inner = inner.replace(/```\s*$/, "").trim();
    return inner;
  }
  /* Any field whose name mentions an error, or a known fix flag, makes Lovable
   * re-wrap the prompt in its error template: drop them all (top level,
   * metadata/context objects and the last chat message). */
  function isErrorKey(k) { return ERROR_KEYS.indexOf(k) !== -1 || /error/i.test(k); }
  function stripKeys(o) {
    if (!o || typeof o !== "object" || Array.isArray(o)) return;
    Object.keys(o).forEach(function (k) { if (isErrorKey(k)) delete o[k]; });
  }
  function stripErrorFields(obj) {
    if (!obj || typeof obj !== "object") return obj;
    stripKeys(obj);
    ["metadata", "context", "options", "meta"].forEach(function (k) { stripKeys(obj[k]); });
    if (Array.isArray(obj.messages) && obj.messages.length) stripKeys(obj.messages[obj.messages.length - 1]);
    return obj;
  }
  var PENDING_MAX_AGE_MS = 180000;
  function readPendingPrompt() {
    try {
      var cached = sessionStorage.getItem("__foxgen_pending_prompt_text");
      var cachedAt = Number(sessionStorage.getItem("__foxgen_pending_prompt_at") || 0);
      if (cached && cached.trim() && (Date.now() - cachedAt < PENDING_MAX_AGE_MS)) return cached.trim();
    } catch (_) {}
    return "";
  }
  /* The prompt Eklas must receive: the cached real prompt when the composer
   * held our placeholder or Lovable's wrapper, else the unwrapped user text.
   * Returns "" when only a placeholder is left (caller blocks the send). */
  function resolveRealPrompt(message) {
    var raw = String(message || "").trim();
    var inner = unwrapErrorTemplate(raw);
    if (!raw || isPlaceholderPrompt(raw)) {
      /* The cache can itself hold a wrapper (composer showed Lovable's template). */
      var cached = unwrapErrorTemplate(readPendingPrompt());
      if (cached && !isPlaceholderPrompt(cached)) return cached;
      if (inner && !isPlaceholderPrompt(inner) && !isErrorTemplate(inner)) return inner;
      return "";
    }
    return raw;
  }

  /* ── user-scoped pool token: bind to the signed-in Lovable account ───── */
  function jwtSub(token) {
    try {
      var part = String(token || "").split(".")[1];
      if (!part) return null;
      part = part.replace(/-/g, "+").replace(/_/g, "/");
      while (part.length % 4) part += "=";
      var p = JSON.parse(atob(part));
      return p.user_id || p.sub || null;
    } catch (_) { return null; }
  }
  var _reportedUid = null;
  function currentUserUid() {
    var t = _userBearer || getUserToken();
    return t ? jwtSub(t) : null;
  }
  function reportUserUid() {
    try {
      var uid = currentUserUid();
      if (!uid || uid === _reportedUid) return;
      _reportedUid = uid;
      window.dispatchEvent(new CustomEvent("__foxgen_user_uid__", { detail: { uid: uid } }));
    } catch (_) {}
  }
  function dropPoolToken(reason) {
    if (!_poolToken) return;
    log("dropping pool token — " + reason);
    _poolToken = null;
    _sessionSyncedProject = null;
    _sessionSyncedTokenHash = null;
    try { window.dispatchEvent(new CustomEvent("__foxgen_pool_clear__", { detail: { reason: reason } })); } catch (_) {}
  }

  /* Read-only Firebase discovery. Never use refresh/custom tokens as ID tokens,
   * and never write credentials back into the page's auth stores. */
  var _indexedUserToken = null;
  function idTokenFrom(value) {
    try {
      if (typeof value === "string" && value.trim().charAt(0) === "{") value = JSON.parse(value);
      var token = typeof value === "string" ? value : value && value.stsTokenManager && value.stsTokenManager.accessToken;
      if (typeof token !== "string" || !/^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return null;
      if (value && typeof value === "object" && value.stsTokenManager.expirationTime && value.stsTokenManager.expirationTime <= Date.now()) return null;
      return token;
    } catch (_) { return null; }
  }

  function getUserToken() {
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i);
        if (key && (key.indexOf("firebase:authUser:") === 0 || key === "__ql_lovable_token")) {
          var token = idTokenFrom(localStorage.getItem(key));
          if (token) return token;
        }
      }
    } catch (_) {}
    try {
      var cookies = document.cookie.split(";");
      for (var ci = 0; ci < cookies.length; ci++) {
        var parts = cookies[ci].trim().split("=");
        var name  = (parts[0] || "").trim();
        var val   = parts.slice(1).join("=").trim();
        if (/^lovable-session-id\.id$/i.test(name)) {
          var cookieToken = idTokenFrom(decodeURIComponent(val));
          if (cookieToken) return cookieToken;
        }
      }
    } catch (_) {}
    return _indexedUserToken;
  }

  function readIndexedUserToken() {
    return new Promise(function (resolve) {
      var finished = false, db = null;
      var timer = setTimeout(function () { finish(null); }, 1500);
      function finish(token) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        _indexedUserToken = token;
        if (db) db.close();
        resolve(token);
      }
      try {
        var req = indexedDB.open("firebaseLocalStorageDb");
        // Do not create a database in signed-out tabs.
        req.onupgradeneeded = function () { req.transaction.abort(); };
        req.onerror = function () { finish(null); };
        req.onblocked = function () { finish(null); };
        req.onsuccess = function () {
          db = req.result;
          if (finished) { db.close(); return; }
          try {
            var tx = db.transaction("firebaseLocalStorage", "readonly");
            var cursor = tx.objectStore("firebaseLocalStorage").openCursor();
            cursor.onerror = function () { finish(null); };
            cursor.onsuccess = function () {
              var row = cursor.result;
              if (!row) { finish(null); return; }
              var record = row.value;
              var key = String(record && record.fbase_key || row.key || "");
              var token = key.indexOf("firebase:authUser:") === 0 ? idTokenFrom(record && record.value) : null;
              if (token) { finish(token); return; }
              row.continue();
            };
          } catch (_) { finish(null); }
        };
      } catch (_) { finish(null); }
    });
  }
  var _userTokenReady = readIndexedUserToken();

  function getProjectId() {
    try {
      var m = location.href.match(/\/projects\/([0-9a-f-]{36})/i);
      if (m) return m[1];
    } catch (_) {}
    return null;
  }

  function readBodyAsync(body) {
    if (!body) return Promise.resolve(null);
    if (typeof body === "string") return Promise.resolve(body);
    if (body instanceof ArrayBuffer) return Promise.resolve(new TextDecoder().decode(body));
    if (typeof Blob !== "undefined" && body instanceof Blob) return body.text();
    if (typeof ReadableStream !== "undefined" && body instanceof ReadableStream) {
      return new Response(body).text();
    }
    return Promise.resolve(null);
  }

  function parseText(text) {
    if (!text) return {};
    try { return JSON.parse(text); } catch (_) { return {}; }
  }

  /* ── extractMessage — handles strings, objects, and multimodal arrays ──── */
  function extractMessage(bodyObj) {
    if (!bodyObj || typeof bodyObj !== "object") return "";

    /* 1. Direct string fields or nested objects */
    var directKeys = ["message", "prompt", "content", "text", "user_message", "originalPrompt"];
    for (var ki = 0; ki < directKeys.length; ki++) {
      var key = directKeys[ki];
      if (typeof bodyObj[key] === "string" && bodyObj[key].trim()) return bodyObj[key];
      if (bodyObj[key] && typeof bodyObj[key] === "object") {
        if (typeof bodyObj[key].content === "string" && bodyObj[key].content.trim()) return bodyObj[key].content;
        if (typeof bodyObj[key].text === "string" && bodyObj[key].text.trim()) return bodyObj[key].text;
      }
    }

    /* 2. Traverse messages array */
    if (Array.isArray(bodyObj.messages) && bodyObj.messages.length > 0) {
      var last = bodyObj.messages[bodyObj.messages.length - 1];
      if (typeof last === "string" && last.trim()) return last;
      if (last && typeof last === "object") {
        if (typeof last.content === "string" && last.content.trim()) return last.content;
        if (typeof last.text === "string" && last.text.trim()) return last.text;
        /* Multimodal array: [ { type: "text", text: "..." }, { type: "file", ... } ] */
        if (Array.isArray(last.content)) {
          for (var ci = 0; ci < last.content.length; ci++) {
            var part = last.content[ci];
            if (part && typeof part === "object") {
              if (typeof part.text === "string" && part.text.trim()) return part.text;
              if (typeof part.content === "string" && part.content.trim()) return part.content;
            }
          }
        }
      }
    }

    return "";
  }

  /* ── extractProjectId — URL-first, body-fallback, location-fallback ─────── */
  function extractProjectId(url, bodyObj) {
    if (bodyObj && (bodyObj.projectId || bodyObj.project_id)) {
      return bodyObj.projectId || bodyObj.project_id;
    }
    var urlMatch = String(url || "").match(/\/projects\/([0-9a-f-]{36})/i);
    if (urlMatch) return urlMatch[1];
    try {
      var locMatch = location.href.match(/\/projects\/([0-9a-f-]{36})/i);
      if (locMatch) return locMatch[1];
    } catch (_) {}
    return "";
  }

  /* ── isAiCall — universal chat detection (supports slugs and UUIDs) ─────── */
  function isAiCall(url, method) {
    if (!url) return false;
    var s = String(url);
    method = (method || "GET").toUpperCase();
    if (method !== "POST" && method !== "PUT") return false;

    /* Strict exclusions: server functions, collaborators, share links */
    if (/\/_serverFn\//i.test(s))   return false;
    if (/\/collaborators/i.test(s)) return false;
    if (/\/share/i.test(s))         return false;

    /* Universal project chat endpoints (supports both slugs and UUIDs) */
    if (/\/projects\/[^/]+\/(chat|chat-stream|prompt|messages|send|dispatch)(?:\?|$|\/)/i.test(s)) {
      if (/\/(queue|cancel|stop|abort|interrupt|typing|feedback|reactions?|retry-status)(\/|$|\?)/i.test(s)) return false;
      return true;
    }

    /* Supabase edge functions */
    if (/supabase\.co\/functions\/v1\//i.test(s)) return true;

    /* Sandbox editor ConnectRPC */
    if (/api2?\.lovable\.dev\/projects\/[^/]+\/sandbox-editor\//i.test(s)) {
      if (/(ChatService|MessageService|PromptService|GenerateService)\//i.test(s)) return true;
      if (/\/(Send|Generate|Dispatch|Submit|RunPrompt|Chat)([A-Z]|$)/i.test(s)) return true;
    }

    return false;
  }

  /* ── WebSocket patch — catch WS-based chat dispatches ─────────────────── */
  function patchWebSocket() {
    if (!_origWSSend) return;
    WebSocket.prototype.send = function foxgenWSSend(data) {
      try {
        /* only inspect text frames */
        if (typeof data === "string" && data.length > 0) {
          var parsed = null;
          try { parsed = JSON.parse(data); } catch (_) {}
          if (parsed) {
            /* Log ALL WS sends when DIAG is on */
            if (DIAG) {
              log("[WS SEND] event=" + (parsed.event || parsed.type || "?") +
                  " topic=" + (parsed.topic || "?") +
                  " | preview: " + data.slice(0, 100));
            }
            /* Check if this is an AI chat send */
            if (isWsChatSend(parsed)) {
              var socket = this;
              requireLicense().then(function (ok) {
              if (!ok) return;
              if (isChatMode()) return _origWSSend.call(socket, nativeChatBody(data));
              log("[WS INTERCEPT] detected WS chat send — routing via pool");
              var msg = extractWsMessage(parsed);
              var pid = getProjectId();
              /* A stale bridge cache must not send under the main account.
               * The shared dispatcher renews/waits before choosing the token. */
              if (msg && pid) {
                msg = resolveRealPrompt(msg);
                if (!msg) {
                  log("[WS INTERCEPT] only a placeholder left — blocking");
                  return;
                }
                stripErrorFields(parsed);
                /* Route via eklas instead */
                dispatchViaEklas(msg, pid, parsed);
                /* Suppress original WS send */
                return;
              }
              return _origWSSend.call(socket, data);
              }).catch(function () {});
              return;
            }
          }
        } else if (data instanceof ArrayBuffer || (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView && ArrayBuffer.isView(data))) {
          /* gRPC-web binary frame — log its presence */
          if (DIAG) {
            log("[WS SEND] binary frame, byteLength=" + (data.byteLength || data.length || "?"));
          }
        }
      } catch (e) {
        /* never break WS */
      }
      return _origWSSend.call(this, data);
    };
    log("WebSocket.prototype.send patched");
  }

  function isWsChatSend(parsed) {
    if (!parsed) return false;

    /* lovable custom protocol — type = "send_message" | "chat" | "prompt" */
    var t = parsed.type;
    if (t === "send_message" || t === "chat" || t === "prompt") return true;

    /* Supabase Realtime event-style */
    var ev = parsed.event;
    if (ev === "chat" || ev === "prompt" || ev === "send_message" || ev === "new_message") return true;

    /* subscribe_head push — lovable sends chat as "push" to head channel */
    if (t === "push" || t === "publish" || t === "broadcast") {
      var pl = parsed.payload || parsed.data || parsed.body || {};
      if (pl.message || pl.prompt || pl.content) return true;
    }

    /* any object with a top-level "message" string that looks like user text */
    var msg = parsed.message || parsed.prompt || parsed.content;
    if (msg && typeof msg === "string" && msg.length > 3) {
      /* exclude subscribe/auth/ping/WS protocol messages */
      if (t && /subscribe|auth|ping|pong|connect|disconnect|heartbeat|ack/i.test(t)) return false;
      if (ev && /subscribe|auth|ping|pong|connect|disconnect|heartbeat|ack/i.test(ev)) return false;
      return true;
    }

    /* nested payload with message */
    if (parsed.payload && typeof parsed.payload === "object") {
      var pl2 = parsed.payload;
      var msg2 = pl2.message || pl2.prompt || pl2.content;
      if (msg2 && typeof msg2 === "string" && msg2.length > 3) return true;
    }

    return false;
  }

  function extractWsMessage(parsed) {
    if (!parsed) return null;
    /* direct fields */
    if (parsed.message && typeof parsed.message === "string") return parsed.message;
    if (parsed.prompt  && typeof parsed.prompt  === "string") return parsed.prompt;
    if (parsed.content && typeof parsed.content === "string") return parsed.content;
    /* nested payload */
    var pl = parsed.payload || parsed.data || parsed.body;
    if (pl && typeof pl === "object") {
      return pl.message || pl.prompt || pl.content || null;
    }
    return null;
  }

  /* ── DOM intercept — hook Send button (LastZone-style) ────────────────── */
  function hookDomSend() {
    /* capture phase so we run before React handlers */
    document.addEventListener("click", function (e) {
      /* The prompt-file engine is the single send pipeline; its final request is
       * routed through Eklas by patchedFetch. A second DOM dispatcher here would
       * race it and send duplicates or the short placeholder. */
      if (isChatMode() || window.__lovablexproPromptFileEngine__) return;
      if (!hasEklasToken()) return;
      var btn = e.target;
      /* walk up to find the button */
      for (var i = 0; i < 5; i++) {
        if (!btn) break;
        if (btn.tagName === "BUTTON" || btn.tagName === "button") break;
        btn = btn.parentElement;
      }
      if (!btn || btn.tagName !== "BUTTON") return;

      /* check if send/submit button in chat area */
      var isSend = (
        btn.type === "submit" ||
        /send|submit|chat/i.test(btn.getAttribute("aria-label") || "") ||
        /send|submit/i.test(btn.getAttribute("data-testid") || "")
      );
      if (!isSend) return;

      /* find textarea */
      var ta = null;
      var form = btn.closest("form");
      if (form) ta = form.querySelector("textarea");
      if (!ta) ta = document.querySelector('textarea[placeholder*="message"], textarea[placeholder*="Message"], textarea[data-testid="chat-input"], textarea');
      if (!ta || !ta.value.trim()) return;

      var message = ta.value.trim();
      var projectId = getProjectId();
      if (!projectId || !message) return;

      log("[DOM INTERCEPT] send button clicked — message: " + message.slice(0, 50) + " project: " + projectId);
      diag("DOM-SEND", "DOM", message.slice(0, 80));

      /* v6.39: ACTUALLY intercept — suppress React handler and route via eklas */
      e.stopImmediatePropagation();
      e.preventDefault();

      requireLicense().then(function (ok) {
      if (!ok) return;
      /* clear the textarea so React doesn't re-fire */
      try {
        var nativeInput = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value");
        if (nativeInput && nativeInput.set) {
          nativeInput.set.call(ta, "");
          ta.dispatchEvent(new Event("input", { bubbles: true }));
        } else {
          ta.value = "";
        }
      } catch (_) {
        ta.value = "";
      }

      try { showToast("Sending…", 3000); } catch (_) {}

      dispatchViaEklas(message, projectId, {}).then(function (resp) {
        if (!resp) { log("[DOM INTERCEPT] eklas dispatch returned no response"); return; }
        log("[DOM INTERCEPT] eklas response status: " + resp.status);
        if (resp.ok || resp.status === 200 || resp.status === 202) {
          try { showToast("Sent", 3000); } catch (_) {}
        } else if (resp.status === 401) {
          log("[DOM INTERCEPT] send unauthorized — account switching is manual");
          try { showToast("Couldn't send (401)", 4000); } catch (_) {}
        } else {
          resp.text().then(function (body) {
            log("[DOM INTERCEPT] eklas error " + resp.status + ": " + body.slice(0, 200));
          }).catch(function () {});
          try { showToast("Couldn't send (" + resp.status + ") — please try again", 4000); } catch (_) {}
        }
      }).catch(function (e) {
        log("[DOM INTERCEPT] eklas dispatch threw: " + e.message);
      });

      }).catch(function () {});
    }, true /* capture */);
    log("DOM send intercept armed");
  }

  /* ── session sync with eklas ────────────────────────────────────────────── */
  function ensureSession(projectId, eklasToken) {
    var fp = tokenIdentity(eklasToken);
    if (_sessionSyncedProject === projectId && _sessionSyncedTokenHash === fp && !_sessionSyncing) {
      return Promise.resolve(true);
    }
    if (_sessionSyncing && _sessionSyncPromise) return _sessionSyncPromise.then(function () { return ensureSession(projectId, eklasToken); });

    _sessionSyncing = true;
    log("syncing eklas session — project: " + projectId);

    _sessionSyncPromise = _origFetch(EKLAS_BASE + "/session", {
      method:  "POST",
      headers: {
        "Content-Type":  "application/json",
        "x-license-key": EKLAS_LICENSE_KEY
      },
      body: JSON.stringify({
        token:      eklasToken || "",
        projectId:  projectId,
        licenseKey: EKLAS_LICENSE_KEY
      })
    })
    .then(function (r) {
      log("session sync status: " + r.status);
      if (!r.ok) throw new Error("Eklas session rejected (" + r.status + ")");
      _sessionSyncedProject   = projectId;
      _sessionSyncedTokenHash = fp;
      _sessionSyncing         = false;
      _sessionSyncPromise     = null;
      return true;
    })
    .catch(function (e) {
      log("session sync error: " + e.message);
      _sessionSyncing     = false;
      _sessionSyncPromise = null;
      throw e;
    });

    return _sessionSyncPromise;
  }

  /* ── synchronizeChatPayload — updates both message and messages array ──── */
  function synchronizeChatPayload(bodyObj, realMessage) {
    if (!bodyObj || typeof bodyObj !== "object") return bodyObj;
    bodyObj.message = realMessage;
    bodyObj.originalPrompt = realMessage;
    stripErrorFields(bodyObj);
    ["prompt", "content", "text", "user_message"].forEach(function (k) {
      if (typeof bodyObj[k] === "string" && (isPlaceholderPrompt(bodyObj[k]) || isErrorTemplate(bodyObj[k]))) bodyObj[k] = realMessage;
    });

    if (Array.isArray(bodyObj.messages) && bodyObj.messages.length > 0) {
      var lastIdx = bodyObj.messages.length - 1;
      var last = bodyObj.messages[lastIdx];
      if (typeof last === "string") {
        bodyObj.messages[lastIdx] = realMessage;
      } else if (last && typeof last === "object") {
        if (typeof last.content === "string") {
          last.content = realMessage;
        } else if (typeof last.text === "string") {
          last.text = realMessage;
        } else if (Array.isArray(last.content)) {
          var textPart = last.content.find(function (p) {
            return p && typeof p === "object" && (typeof p.text === "string" || typeof p.content === "string");
          });
          if (textPart) {
            if (typeof textPart.text === "string") textPart.text = realMessage;
            else textPart.content = realMessage;
          } else {
            last.content.unshift({ type: "text", text: realMessage });
          }
        }
      }
    }
    return bodyObj;
  }

  /* ── call eklas /chat ────────────────────────────────────────────────── */
  function eklasChat(message, projectId, extraFields, switched) {
    return requireLicense().then(function (ok) {
    if (!ok) return syntheticError("Active license required");
    log("calling eklas /chat — project: " + projectId + " | msg: " + String(message || "").slice(0, 60));
    var patchedBody = synchronizeChatPayload(Object.assign({}, extraFields || {}), message);
    var body = Object.assign({}, patchedBody, {
      message:    message,
      projectId:  projectId,
      licenseKey: EKLAS_LICENSE_KEY,
      intent:     "edit"
    });
    /* User-authorized experiment, not a verified LastZone/Eklas contract.
     * Capture switched mode with the queued session, never from later globals. */
    if (switched) {
      body.intent = "visual_edit";
      body.view = "preview";
      body.thread_id = patchedBody.thread_id || "main";
      body.selected_elements = Array.isArray(patchedBody.selected_elements) && patchedBody.selected_elements.length
        ? patchedBody.selected_elements
        : [{ tag_name: "div", selector: "#root", component_name: "src/App.tsx", inner_text: "" }];
    }
    stripErrorFields(body);
    if (isErrorTemplate(body.message)) body.message = unwrapErrorTemplate(body.message);
    /* Last line of defence: Eklas never receives a placeholder or a wrapper. */
    if (!body.message || isPlaceholderPrompt(body.message) || isErrorTemplate(body.message)) {
      log("refusing to relay a placeholder/error-template prompt");
      return Promise.resolve(syntheticError("LovableXPro: prompt not readable"));
    }

    return _origFetch(EKLAS_BASE + "/chat", {
      method:  "POST",
      headers: {
        "Content-Type":  "application/json",
        "x-license-key": EKLAS_LICENSE_KEY,
        "x-api-key":     EKLAS_LICENSE_KEY
      },
      body: JSON.stringify(body)
    }).then(function (resp) {
      if (resp.ok || resp.status === 200 || resp.status === 202) {
        try {
          sessionStorage.removeItem("__foxgen_pending_prompt_text");
          sessionStorage.removeItem("__foxgen_pending_prompt_at");
        } catch (_) {}
        return resp;
      }
      /* On non-2xx: clone and check for missing-collaborator error */
      return resp.clone().json().then(function (data) {
        try { checkMissingCollaborator(data); } catch (_) {}
        return resp;
      }).catch(function () { return resp; });
    });
    });
  }

  function relayWithSession(projectId, token, message, extraFields) {
    var switched = !!(_poolSelected && _poolToken && token === _poolToken);
    var result = _relayQueue.then(function () {
      if (!token) throw new Error("Session not ready");
      return ensureSession(projectId, token).then(function () {
        return eklasChat(message, projectId, extraFields || {}, switched);
      });
    });
    /* Failed jobs must not poison later sends. */
    _relayQueue = result.catch(function () {});
    return result;
  }

  /* ── dispatch via eklas (used from WS intercept and DOM intercept) ─────── */
  function dispatchViaEklas(message, projectId, extraFields) {
    return requireLicense().then(function (ok) {
    if (!ok) return syntheticError("Active license required");
    return refreshPoolSession(false).then(function (state) {
    if (!state.ok && state.selected) return syntheticError("Switched session needs renewal; your account has been kept.");
    /* A selected pool account without a usable token must never fall back to the signed-in user's own token. */
    if (state.selected && !_poolToken) return syntheticError("Switched session needs renewal; your account has been kept.");
    return _userTokenReady.then(function () { return waitForEklasToken(null, null, TOKEN_WAIT_MS); }).then(function (eklasToken) {
    if (!eklasToken) return syntheticError("LovableXPro: session not ready");
    var retried = false;

    if (projectId !== _sessionSyncedProject || tokenIdentity(eklasToken) !== _sessionSyncedTokenHash) {
      _sessionSyncedProject   = null;
      _sessionSyncedTokenHash = null;
    }

    function send() { return relayWithSession(projectId, eklasToken, message, extraFields); }
    function renewAndSend() {
      retried = true;
      return refreshPoolSession(true).then(function (result) {
        if (!result.ok || !_poolToken) throw new Error("Session renewal failed; selected account retained.");
        eklasToken = _poolToken;
        _sessionSyncedProject = null;
        _sessionSyncedTokenHash = null;
        return send();
      });
    }
    return send()
      .then(function (resp) { return resp.status === 401 && _poolToken ? renewAndSend() : resp; })
      .then(function (resp) {
        log("eklas dispatch status: " + resp.status);
        return resp;
      })
      .catch(function (e) {
        if (!retried && _poolToken && /\(401\)/.test(String(e && e.message))) return renewAndSend();
        log("eklas dispatch error: " + e.message);
        return syntheticError("Session could not be renewed; your selected account has been kept.");
      });
    });
    });
    });
  }

  /* LastZone-style: on relay success hand Lovable's UI a plain 202 so it never
   * enters its error-recovery flow (which re-sends the composer text wrapped
   * in "For the code present, I get the error below…"). */
  function syntheticAccepted() {
    return new Response(JSON.stringify({ ok: true, status: 202, accepted: true }), {
      status:  202,
      headers: { "Content-Type": "application/json" }
    });
  }

  /* A lovable.dev project POST that carries our placeholder or Lovable's error
   * wrapper is a chat send on an endpoint isAiCall does not know yet: route it
   * through Eklas instead of letting it reach Lovable natively. */
  function carriesPromptWrapper(url, body) {
    if (typeof body !== "string" || !/lovable\.dev/i.test(url)) return false;
    if (!/\/projects\/[0-9a-f-]{36}/i.test(url)) return false;
    if (/\/_serverFn\/|\/collaborators|\/share/i.test(url)) return false;
    return String(extractMessage(parseText(body)) || "").trim() === "." || body.indexOf("Carry out what is required in the file.") !== -1 || body.indexOf("prompt.intxt") !== -1 ||
      /for the code present,?\s+I get the error below/i.test(body);
  }

  function syntheticError(reason) {
    log("synthetic error: " + reason);
    return new Response(JSON.stringify({ error: reason, code: "EKLAS_ERROR" }), {
      status:  500,
      headers: { "Content-Type": "application/json" }
    });
  }

  /* ── main patched fetch ──────────────────────────────────────────────── */
  window.fetch = function patchedFetch(input, init) {
    var isRequestInstance = typeof Request !== "undefined" && input instanceof Request;
    var url    = isRequestInstance ? input.url : String(input || "");
    var method = (init && init.method) || (isRequestInstance ? input.method : null) || "GET";

    /* DIAGNOSTIC: log ALL POST requests (not just AI calls) */
    if (method.toUpperCase() === "POST" && DIAG) {
      diag(url, method, "");
    }

    rememberUserBearer(url, input, init);
    if (isChatMode() && isAiCall(url, method)) return requireLicense().then(function (ok) { return ok ? sendNativeChat(input, init) : syntheticError("Active license required"); });

    if (!isAiCall(url, method)) {
      var wrapped = false;
      try {
        wrapped = /^(POST|PUT)$/i.test(method) && !!init && carriesPromptWrapper(url, init.body);
      } catch (_) {}
      if (!wrapped) return _origFetch(input, init);
      log("prompt placeholder on an unlisted chat endpoint — routing via Eklas: " + url.slice(0, 120));
    }

    return requireLicense().then(function (ok) {
    if (!ok) return syntheticError("Active license required");
    log("intercepted AI call: " + url.slice(0, 80));

    /* Non-destructive body read — clone Request objects so original is not consumed */
    var bodyPromise = Promise.resolve("");
    if (init && typeof init.body === "string") {
      bodyPromise = Promise.resolve(init.body);
    } else if (isRequestInstance) {
      bodyPromise = input.clone().text().catch(function () { return ""; });
    } else if (init && init.body) {
      bodyPromise = readBodyAsync(init.body);
    }

    return bodyPromise.then(function (bodyText) {
      // Wait for read-only IndexedDB discovery before deciding there is no token.
      return _userTokenReady.then(function () { return bodyText; });
    }).then(function (bodyText) {
      var bodyObj   = parseText(bodyText);
      var message   = extractMessage(bodyObj);
      var projectId = extractProjectId(url, bodyObj);

      /* Prompt-to-File bridge sync: if no message OR placeholder text,
       * pull the real prompt from sessionStorage (set by foxgen_prompt_file.js) */
      var hadWrapper = isPlaceholderPrompt(message) || isErrorTemplate(message);
      message = resolveRealPrompt(message);
      if (hadWrapper && message) log("synced real prompt (placeholder/error wrapper removed): " + message.slice(0, 50));
      stripErrorFields(bodyObj);

      log("parsed — message: " + String(message).slice(0, 50) + " | projectId: " + projectId);

      // Circuit breaker: If projectId is present, this IS a chat call.
      // NEVER pass through natively when message is empty or missing token!
      if (!message && !projectId) {
        log("Not an active chat message payload — passing through");
        return _origFetch(input, init);
      }

      /* Before a switch, route with the signed-in user's own token; after a switch,
       * with the pool token. Chat calls never reach Lovable's native endpoint:
       * wait briefly for a token, otherwise block the send. */
      reportUserUid();
      return refreshPoolSession(false).then(function (state) {
        if (!state.ok && state.selected) throw new Error("Switched session needs renewal. Please retry; your selected account has been kept.");
        if (state.selected && !_poolToken) throw new Error("Switched session needs renewal. Please retry; your selected account has been kept.");
        return waitForEklasToken(input, init, TOKEN_WAIT_MS);
      }).then(function (eklasToken) {
      var switched = !!_poolToken;
      if (!eklasToken) {
        log("no pool or user token after " + TOKEN_WAIT_MS + "ms — blocking native send");
        try { showToast("LovableXPro: syncing session — please send again in a moment", 4000); } catch (_) {}
        return syntheticError("LovableXPro: session not ready");
      }
      if (!message) {
        log("chat call without a readable prompt — not sending natively");
        return syntheticError("LovableXPro: prompt not readable");
      }

      if (projectId !== _sessionSyncedProject || tokenIdentity(eklasToken) !== _sessionSyncedTokenHash) {
        _sessionSyncedProject   = null;
        _sessionSyncedTokenHash = null;
      }

      function relay() {
        return relayWithSession(projectId, eklasToken, message, bodyObj);
      }
      /* One retry on a transient network failure (e.g. right after a switch);
       * never fall back to the native endpoint once a token exists. */
      return relay().catch(function (e) {
        log("eklas transient error, retrying once: " + (e && e.message));
        _sessionSyncedProject = null;
        _sessionSyncedTokenHash = null;
        if (switched && /\(401\)/.test(String(e && e.message))) {
          return refreshPoolSession(true).then(function (state) {
            if (!state.ok || !_poolToken) throw new Error("Session renewal failed; your selected account has been kept.");
            eklasToken = _poolToken;
            return relay();
          });
        }
        return new Promise(function (r) { setTimeout(r, 500); }).then(relay);
      }).then(function (eklasResp) {
        if (eklasResp.status === 401 && switched) {
          return refreshPoolSession(true).then(function (state) {
            if (!state.ok || !_poolToken) throw new Error("Session renewal failed; your selected account has been kept.");
            eklasToken = _poolToken;
            _sessionSyncedProject = null;
            _sessionSyncedTokenHash = null;
            return relay();
          });
        }
        return eklasResp;
      }).then(function (eklasResp) {
        log("eklas /chat status: " + eklasResp.status);
        if (eklasResp.ok || eklasResp.status === 200 || eklasResp.status === 202) {
          return syntheticAccepted();
        }
        // A project-access failure must not silently return to the main account.
        return eklasResp.text().then(function (errBody) {
          log("eklas error " + eklasResp.status + ": " + errBody.slice(0, 300));
          /* Check for "Please invite <email>" in error body — means pool account
           * is not yet a collaborator on this project. Auto-add via DOM.      */
          var inviteMatch = errBody.match(/please invite ([^\s"',]+@[^\s"',]+)/i);
          if (inviteMatch) {
            var targetEmail = inviteMatch[1] || _poolEmail;
            log("eklas " + eklasResp.status + ": pool not collaborator — auto-inviting: " + targetEmail);
            try {
              autoAddCollaboratorViaDOM(targetEmail).then(function (ok) {
                log("autoAddCollaboratorViaDOM result: " + ok);
                if (ok) try { showToast("Switching…", 4000); } catch (_) {}
              }).catch(function () {});
            } catch (_) {}
          }
          /* Errors never initiate account switching; only the user's Switch action does. */
          if (!switched && (eklasResp.status === 401 || eklasResp.status === 402 || eklasResp.status === 429)) {
            try { showToast("Free prompts used — tap Switch to continue", 5000); } catch (_) {}
          }
          return syntheticError("LovableXPro " + eklasResp.status + ": " + errBody.slice(0, 120));
        });
      }).catch(function (e) {
        log("eklas network error: " + e.message);
        return syntheticError("LovableXPro unreachable: " + e.message);
      });
      });

    }).catch(function (e) {
      log("body read error: " + e.message);
      return syntheticError("LovableXPro read error: " + e.message);
    });
    });
  };

  /* ── MAIN world clipboard trap ──────────────────────────────────────────
   * Isolated world (trivis-vx-bar.js) cannot intercept clipboard writes
   * made by React in MAIN world.  Patch here so we catch invite links.
   * When captured, dispatch a CustomEvent that the isolated-world bridge
   * (zokys-pool-bridge.js) listens for and relays to the SW.             */
  (function installClipboardTrap() {
    try {
      if (!navigator.clipboard || !navigator.clipboard.writeText) return;
      var origWriteText = navigator.clipboard.writeText.bind(navigator.clipboard);
      navigator.clipboard.writeText = function (text) {
        try {
          if (text && typeof text === "string" && (
            /lovable\.dev.*invitation/i.test(text) ||
            /lovable\.dev.*[?&](invitation|token|invite|magic_link)=/i.test(text) ||
            /lovable\.dev\/(?:invite|join)\//i.test(text) ||
            /lovable\.dev\/projects\/[0-9a-f-]{36}/i.test(text)
          )) {
            log("clipboard trap: captured invite link — " + text.slice(0, 80));
            window.dispatchEvent(new CustomEvent("__foxgen_invite_captured__", {
              detail: { url: text }
            }));
          }
        } catch (_) {}
        return origWriteText(text);
      };
      log("MAIN-world clipboard trap armed");
    } catch (e) {
      log("clipboard trap install error: " + e.message);
    }
  })();

  /* ── bootstrapLovableSession (LastZone Mechanism A parity) ─────────────
   * 1. Write pool Firebase auth to IndexedDB (firebaseLocalStorageDb)
   * 2. Call Lovable's _serverFn to mint real session cookies
   * This eliminates 401 Unauthorized by giving the browser genuine cookies.  */
  var FIREBASE_API_KEY = "AIzaSyBQNjlw9Vp4tP4VVeANzyPJnqbG2wLbYPw";

  function writeFirebaseToIndexedDB(poolToken, poolEmail, poolUid) {
    if (window.__LX_RESTORING_MAIN__) return Promise.resolve(false);
    return new Promise(function (resolve) {
      try {
        var req = indexedDB.open("firebaseLocalStorageDb");
        req.onsuccess = function (e) {
          var db = e.target.result;
          try {
            var tx = db.transaction(["firebaseLocalStorage"], "readwrite");
            var store = tx.objectStore("firebaseLocalStorage");
            store.put({
              fbase_key: "firebase:authUser:" + FIREBASE_API_KEY + ":[DEFAULT]",
              value: {
                uid: poolUid,
                email: poolEmail,
                stsTokenManager: {
                  accessToken: poolToken,
                  expirationTime: Date.now() + 3600000
                }
              }
            });
            tx.oncomplete = function () { resolve(true); };
            tx.onerror = function () { resolve(false); };
          } catch (_) { resolve(false); }
        };
        req.onerror = function () { resolve(false); };
      } catch (_) { resolve(false); }
    });
  }

  function discoverServerFnHash() {
    /* Scan page scripts for handler(ne("<hash>")) pattern containing idToken */
    try {
      var scripts = document.querySelectorAll("script");
      for (var si = 0; si < scripts.length; si++) {
        var src = scripts[si].textContent || "";
        if (!src.includes("idToken")) continue;
        var m = src.match(/handler\s*\(\s*ne\s*\(\s*["']([a-f0-9]{64})["']\s*\)\s*\)/);
        if (m && m[1]) {
          log("discovered _serverFn hash: " + m[1].slice(0, 16) + "...");
          return m[1];
        }
      }
    } catch (_) {}
    return null;
  }

  function bootstrapLovableSession(poolToken, poolEmail, poolUid) {
    if (!poolToken || window.__LX_RESTORING_MAIN__) return Promise.resolve(false);
    log("bootstrapLovableSession start — email: " + (poolEmail || "?"));

    /* Step 1: write to IndexedDB */
    return writeFirebaseToIndexedDB(poolToken, poolEmail || "", poolUid || "").then(function (dbOk) {
      log("IndexedDB write: " + (dbOk ? "ok" : "failed") + " — continuing to _serverFn");

      /* Step 2: discover _serverFn hash and call to mint cookies */
      var serverFnHash = discoverServerFnHash();
      if (!serverFnHash) {
        log("_serverFn hash not found in page scripts — skipping cookie mint");
        return false;
      }

      return _origFetch("https://lovable.dev/_serverFn/" + serverFnHash, {
        method: "POST",
        headers: {
          "x-tsr-serverFn": "true",
          "Content-Type": "application/json",
          "Accept": "application/x-tss-framed, application/x-ndjson, application/json"
        },
        body: JSON.stringify({
          t: { t: 10, i: 0, p: { k: ["data"], v: [{ t: 10, i: 1, p: { k: ["idToken"], v: [{ t: 1, s: poolToken }] } }] } },
          f: 127,
          m: []
        }),
        credentials: "include"
      }).then(function (resp) {
        log("_serverFn response: " + resp.status + " — cookies should be set");
        return resp.ok || resp.status < 400;
      }).catch(function (e) {
        log("_serverFn call error: " + e.message);
        return false;
      });
    });
  }

  /* Listen for FOXGEN_TOKEN_READY from SW (via bridge) — update pool token
   * and trigger session bootstrap without page reload */
  window.addEventListener("message", function (evt) {
    if (!evt.data) return;
    var msg = evt.data;
    if (msg.type === "FOXGEN_TOKEN_READY" && msg.id_token && !window.__LX_RESTORING_MAIN__) {
      log("FOXGEN_TOKEN_READY received — updating selected session");
      var prev = _poolToken;
      _poolToken = msg.id_token;
      if (msg.email) _poolEmail = msg.email;
      _sessionSyncedProject   = null;
      _sessionSyncedTokenHash = null;
      if (prev !== msg.id_token) {
        try { showToast("Switched", 3000); } catch (_) {}
        bootstrapLovableSession(msg.id_token, msg.email || "", msg.uid || "");
      }
    }
    if (msg.type === "FOXGEN_TOKEN_MISSING") {
      log("FOXGEN_TOKEN_MISSING echoed back — pool token unavailable");
      try { showToast("Tap Switch to continue.", 5000); } catch (_) {}
    }
  });

  /* ── extractProjectIdFromUrl ─────────────────────────────────────────────── */
  function extractProjectIdFromUrl() {
    var match = window.location.pathname.match(/\/projects\/([a-f0-9-]{36})/i);
    return match ? match[1] : null;
  }

  /* ── autoAddCollaboratorViaDOM ───────────────────────────────────────────────
   * v6.38.10 architecture + Radix-safe clicks. Radix menus/dialogs open on
   * pointerdown, so a bare .click() is not enough. Sequence:
   * Share button (or center pill → Share item) → email input (fuzzy) → native
   * setter → Invite (or Enter) → wait 1500ms → FOXGEN_INVITE_SENT → close.   */
  async function autoAddCollaboratorViaDOM(poolEmail) {
    if (!poolEmail || typeof poolEmail !== "string") {
      console.warn("[FoxGEN] autoAddCollaboratorViaDOM: No email provided");
      return false;
    }
    if (window.__foxgen_inviting) { console.log("[FoxGEN] invite already running"); return false; }
    window.__foxgen_inviting = true;

    var projectId = extractProjectIdFromUrl();
    var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    var visible = function (el) {
      if (!el) return false;
      var r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
    };
    var txtOf = function (el) { return ((el && (el.innerText || el.textContent)) || "").replace(/\s+/g, " ").trim(); };
    function realClick(el) {
      try { el.scrollIntoView({ block: "nearest" }); } catch (_) {}
      var r = el.getBoundingClientRect();
      var o = { bubbles: true, cancelable: true, composed: true, view: window, button: 0, buttons: 1,
                clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, pointerId: 1, pointerType: "mouse", isPrimary: true };
      try { el.dispatchEvent(new PointerEvent("pointerover", o)); el.dispatchEvent(new PointerEvent("pointerenter", o)); } catch (_) {}
      try { el.dispatchEvent(new PointerEvent("pointerdown", o)); } catch (_) {}
      el.dispatchEvent(new MouseEvent("mousedown", o));
      try { el.focus && el.focus(); } catch (_) {}
      o.buttons = 0;
      try { el.dispatchEvent(new PointerEvent("pointerup", o)); } catch (_) {}
      el.dispatchEvent(new MouseEvent("mouseup", o));
      el.dispatchEvent(new MouseEvent("click", o));
    }
    function escape() {
      var t = document.activeElement || document.body;
      t.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
    }
    var CLICKABLE = "button,a,[role='menuitem'],[role='button'],[role='option'],[tabindex],div.cursor-pointer,[data-radix-collection-item]";
    var LAYER = "[role='menu'],[role='dialog'],[role='alertdialog'],[data-vaul-drawer],[data-radix-popper-content-wrapper],[data-radix-menu-content],[data-state='open']";
    var openedLayers = [];
    function ownUI(el) {
      return !!el.closest("#foxgen-toast,#zokys-vx-bar,[id^='foxgen'],[id^='zokys'],[id^='vx-'],[class*='zk-']");
    }
    function usable(el) {
      return visible(el) && !ownUI(el) && !el.disabled && el.getAttribute("aria-disabled") !== "true" &&
        !el.closest("[hidden],[inert],[aria-hidden='true']") && getComputedStyle(el).display !== "none";
    }
    function labelOf(el) {
      var parts = Array.from(el.childNodes).map(function (n) { return n.textContent || ""; });
      return [txtOf(el), parts.join(" "), el.getAttribute("aria-label") || "", el.getAttribute("title") || ""].join(" ").replace(/\s+/g, " ").trim();
    }
    function visibleLayers() {
      return Array.from(document.querySelectorAll(LAYER)).filter(usable);
    }
    function snapshotLayers() {
      return new Set(Array.from(document.querySelectorAll("body *")).filter(function (el) {
        var pos = getComputedStyle(el).position;
        return usable(el) && (el.matches(LAYER) || pos === "fixed" || pos === "absolute");
      }));
    }
    function captureLayers(before) {
      var next = Array.from(document.querySelectorAll("body *")).filter(function (el) {
        if (!usable(el) || before.has(el)) return false;
        var pos = getComputedStyle(el).position;
        return el.matches(LAYER) || pos === "fixed" || pos === "absolute";
      });
      openedLayers = openedLayers.filter(usable).concat(next.filter(function (el) { return openedLayers.indexOf(el) < 0; }));
    }
    function candidates() {
      var roots = openedLayers.filter(usable).concat(visibleLayers());
      var items = [];
      roots.forEach(function (root) {
        if (root.matches(CLICKABLE)) items.push(root);
        items = items.concat(Array.from(root.querySelectorAll(CLICKABLE)));
      });
      return Array.from(new Set(items)).filter(usable).sort(function (a, b) {
        var ar = a.getBoundingClientRect(), br = b.getBoundingClientRect();
        return ar.width * ar.height - br.width * br.height;
      });
    }
    function diagnostic(step) {
      var report = { step: step, items: candidates().slice(0, 25).map(function (el) {
        return { tag: el.tagName, role: el.getAttribute("role"), text: txtOf(el).slice(0, 100), ariaLabel: el.getAttribute("aria-label") };
      }) };
      window.__foxgen_last_diag = report;
      console.warn("[FoxGEN] DIAG " + JSON.stringify(report));
    }
    function findEmailInput() {
      var all = Array.from(document.querySelectorAll("input")).filter(function (el) {
        if (!usable(el) || el.readOnly || /^(hidden|password|checkbox|radio|file|submit|button)$/i.test(el.type)) return false;
        var labels = Array.from(el.labels || []).map(txtOf).join(" ");
        return el.type === "email" || /email|e-mail|name@|invite/i.test([
          el.placeholder, el.name, el.getAttribute("aria-label"),
          (el.getAttribute("aria-labelledby") || "").split(/\s+/).map(function (id) { return txtOf(document.getElementById(id)); }).join(" "), labels
        ].join(" "));
      });
      return all.find(function (el) { return el.closest(LAYER) || openedLayers.some(function (root) { return root.contains(el); }); }) || all[0] || null;
    }
    async function waitForEmail() {
      for (var i = 0; i < 14; i++) {
        var input = findEmailInput();
        if (input) return input;
        await sleep(150);
      }
      return null;
    }
    async function openInviteStep() {
      var input = findEmailInput();
      if (input) return input;
      var step = candidates().find(function (el) {
        return /\b(invite(?: members| people| collaborators?)?|add people|add collaborators?)\b/i.test(labelOf(el)) && !/copy|link/i.test(labelOf(el));
      });
      if (step) {
        var before = snapshotLayers();
        realClick(step);
        await sleep(200);
        captureLayers(before);
        return await waitForEmail();
      }
      return null;
    }

    function findDirectShareButton() {
      var explicit = Array.from(document.querySelectorAll(
        "button[data-testid*='share' i], button[aria-label*='share' i], button[aria-label*='collaborat' i], button[aria-label*='invite' i]"
      )).find(visible);
      if (explicit && usable(explicit)) return explicit;
      return Array.from(document.querySelectorAll("button, [role='button']")).find(function (b) {
        if (!usable(b)) return false;
        if (b.closest("#zokys-vx-bar, [id^='zokys'], [id^='vx-'], [class*='zk-']")) return false;
        return /^(share|invite|collaborators)$/i.test(txtOf(b));
      }) || null;
    }

    function findCenterPill() {
      var winW = window.innerWidth || 390;
      var cands = Array.from(document.querySelectorAll(
        "header button, nav button, [role='banner'] button, div.sticky button, [aria-haspopup], [role='combobox'], button"
      ));
      var best = null;
      for (var i = 0; i < cands.length; i++) {
        var btn = cands[i];
        if (!usable(btn)) continue;
        var r = btn.getBoundingClientRect();
        if (r.top > 120 || r.bottom < 5) continue;
        var cx = r.left + r.width / 2;
        if (cx < winW * 0.15 || cx > winW * 0.85) continue;
        var hasChevron = !!btn.querySelector(
          "svg.lucide-chevron-down, svg.lucide-chevrons-up-down, svg polyline, svg path[d*='m6 9'], svg path[d*='M6 9']"
        );
        var popup = btn.getAttribute("aria-haspopup");
        if (hasChevron || popup === "menu" || popup === "true" || btn.getAttribute("aria-expanded") !== null) return btn;
        if (!best && txtOf(btn).length > 0) best = btn;
      }
      return best;
    }

    function findShareMenuItem() {
      return candidates().find(function (el) {
        return /\b(share|invite|collaborators?)\b/i.test(labelOf(el)) && !/copy|unshare|disable sharing/i.test(labelOf(el));
      }) || null;
    }

    try {
      console.log("[FoxGEN] Starting DOM invite sequence for:", poolEmail);

      /* Preserve the six-attempt startup retry; poll animated layers for two seconds. */
      var emailInput = findEmailInput();
      for (var attempt = 1; attempt <= 6 && !emailInput; attempt++) {
        var existing = findShareMenuItem();
        var trigger = existing || findDirectShareButton() || findCenterPill();
        if (!trigger) { await sleep(800); continue; }
        var before = snapshotLayers();
        console.log("[FoxGEN] Opening project Share controls (attempt " + attempt + ")");
        realClick(trigger);
        await sleep(150);
        captureLayers(before);
        emailInput = await waitForEmail();
        var clicked = new Set([trigger]);
        for (var depth = 0; depth < 3 && !emailInput; depth++) {
          var item = null;
          for (var poll = 0; poll < 14 && !item; poll++) {
            captureLayers(before);
            item = findShareMenuItem();
            if (item && clicked.has(item)) item = null;
            if (!item) await sleep(150);
          }
          if (!item) break;
          clicked.add(item);
          console.log("[FoxGEN] Clicking Share menu item");
          var layerBefore = snapshotLayers();
          realClick(item);
          if (item.getAttribute("aria-haspopup")) {
            item.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", code: "ArrowRight", bubbles: true }));
          }
          await sleep(200);
          captureLayers(layerBefore);
          emailInput = await waitForEmail();
          if (!emailInput) emailInput = await openInviteStep();
        }
        if (!emailInput) emailInput = await openInviteStep();
        if (!emailInput) { diagnostic("Share or invite field not found"); escape(); await sleep(800); }
      }
      if (!emailInput) { diagnostic("No collaborator email input"); return false; }

      /* React-controlled fields must receive their native setter and input events. */
      emailInput.focus();
      var desc = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value");
      if (!desc || !desc.set) { diagnostic("Email setter unavailable"); return false; }
      desc.set.call(emailInput, "");
      emailInput.dispatchEvent(new Event("input", { bubbles: true }));
      emailInput.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, data: poolEmail, inputType: "insertText" }));
      desc.set.call(emailInput, poolEmail);
      emailInput.dispatchEvent(new InputEvent("input", { bubbles: true, data: poolEmail, inputType: "insertText" }));
      emailInput.dispatchEvent(new Event("change", { bubbles: true }));
      await sleep(350);
      emailInput = findEmailInput() || emailInput;
      if (emailInput.value !== poolEmail) {
        emailInput.focus();
        emailInput.select();
        try { document.execCommand("insertText", false, poolEmail); } catch (_) {}
        emailInput.dispatchEvent(new Event("input", { bubbles: true }));
        emailInput.dispatchEvent(new Event("change", { bubbles: true }));
        await sleep(200);
        if (emailInput.value !== poolEmail) { diagnostic("Email value did not persist"); return false; }
      }

      /* Step 3: click Invite (never Copy link), else Enter */
      var dialog = emailInput.closest(LAYER) || openedLayers.filter(usable).find(function (root) { return root.contains(emailInput); }) ||
                   emailInput.closest("form") || document.body;
      var inviteBtn = null;
      for (var ib = 0; ib < 6 && !inviteBtn; ib++) {
        inviteBtn = Array.from(dialog.querySelectorAll("button")).find(function (b) {
          var t = txtOf(b).toLowerCase();
          if (/copy/.test(t)) return false;
          return usable(b) &&
                 (t === "invite" || t === "add" || t === "send" || t.indexOf("send invite") !== -1 || t.indexOf("invite collaborator") !== -1);
        }) || null;
        if (!inviteBtn) await sleep(200);
      }
      if (inviteBtn) {
        console.log("[FoxGEN] Clicking Invite button...");
        realClick(inviteBtn);
      } else {
        console.log("[FoxGEN] Invite button not found/disabled — pressing Enter");
        var kd = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true };
        emailInput.dispatchEvent(new KeyboardEvent("keydown", kd));
        emailInput.dispatchEvent(new KeyboardEvent("keypress", kd));
        emailInput.dispatchEvent(new KeyboardEvent("keyup", kd));
        var form = emailInput.closest("form");
        if (form && form.requestSubmit) { try { form.requestSubmit(); } catch (_) {} }
      }

      /* Step 4: let Lovable register the pending invite, then ask SW to accept */
      console.log("[FoxGEN] Waiting 1500ms for Lovable to register pending invite...");
      await sleep(1500);
      window.postMessage({ type: "FOXGEN_INVITE_SENT", projectId: projectId, poolEmail: poolEmail }, "*");

      /* Step 5: close dialog */
      var closeBtn = dialog.querySelector("button[aria-label*='close' i]");
      if (closeBtn) realClick(closeBtn); else escape();

      console.log("[FoxGEN] DOM invite sequence completed successfully.");
      try { showToast("Switching…", 3000); } catch (_) {}
      return true;
    } catch (err) {
      diagnostic("Exception: " + (err && err.message));
      console.error("[FoxGEN] autoAddCollaboratorViaDOM error:", err && err.message);
      return false;
    } finally {
      window.__foxgen_inviting = false;
    }
  }

  window.autoAddCollaboratorViaDOM = autoAddCollaboratorViaDOM;

  /* ── checkMissingCollaborator — auto-detect uninvited pool account from response ── */
  function checkMissingCollaborator(responseData) {
    if (!responseData) return;
    var errMsg = responseData.error || responseData.message || "";
    if (typeof errMsg === "string") {
      var match = errMsg.match(/Please\s+invite\s+([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\s+to\s+your\s+project/i);
      if (match && match[1]) {
        console.log("[FoxGEN Pro] 🔄 Auto-detected uninvited pool collaborator:", match[1]);
        window.autoAddCollaboratorViaDOM(match[1]);
      }
    }
  }

  /* ── Message Listener to Trigger Auto-Add ─────────────────────────────────── */
  window.addEventListener("message", function (event) {
    if (event.data && event.data.type === "ZOKYS_AUTO_INVITE_POOL") {
      var email = event.data.poolEmail || event.data.email;
      if (email) {
        window.autoAddCollaboratorViaDOM(email);
      }
    }
  });

  /* ── boot ─────────────────────────────────────────────────────────────── */
  /* NOTE: chrome.storage.onChanged is NOT available in MAIN world.
   * Pool token updates are received via the "__foxgen_bridge__" CustomEvent
   * dispatched by the isolated-world bridge (zokys-pool-bridge.js).
   * See the window.addEventListener("__foxgen_bridge__") block above. */
  loadPoolToken().then(function (t) {
    if (t) {
      log("restored selected pool session from storage");
      _sessionSyncedProject   = null;
      _sessionSyncedTokenHash = null;
    }

    /* patch WebSocket after pool token loaded */
    patchWebSocket();

    /* hook DOM send button */
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", hookDomSend);
    } else {
      hookDomSend();
    }
  });

  log("eklas proxy armed — collaborator invite and session checks active");

})();
