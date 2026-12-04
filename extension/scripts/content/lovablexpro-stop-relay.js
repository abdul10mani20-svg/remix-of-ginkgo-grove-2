/**
 * LovableXPro — stop relay (MAIN world, document_start).
 *
 * Lovable's Stop control asks Lovable's servers to cancel the running reply.
 * When that request fails, the Stop control goes stale: pressing it again does
 * nothing and the reply keeps spending credits. This relay:
 *  1. watches the page's own cancel requests (fetch and WebSocket frames)
 *  2. silently retries a cancel that failed (network error or non-2xx)
 *  3. on request from the isolated-world auto-stop, replays the last cancel
 *     the page sent, so a stale Stop control is not the only way to stop
 * It never sends a new kind of request, never stores sign-in tokens outside
 * memory, and never touches chat messages, the composer or any control.
 */
(function () {
  "use strict";
  if (window.__lovablexproStopRelayV1__) return;
  window.__lovablexproStopRelayV1__ = true;
  if (!/(^|\.)lovable\.dev$/i.test(location.hostname || "")) return;

  var nativeFetch = typeof window.fetch === "function" ? window.fetch.bind(window) : null;
  var nativeWSSend = null;
  try { nativeWSSend = WebSocket.prototype.send; } catch (_) {}

  var RETRY_DELAYS = [400, 1100, 2200];
  var REPLAY_MAX_AGE_MS = 6 * 60 * 60 * 1000;
  var REPLAY_THROTTLE_MS = 1200;
  var STORE_KEY = "lxp_cancel_template_v1";

  var CANCEL_PATH_RE = /(^|[\/_.-])(cancel|stop|abort|interrupt)(?:[_-]?(generation|generating|response|reply|stream|run|message|chat|agent|task))?([\/_.?-]|$)/i;
  var CANCEL_BODY_RE = /"(?:type|action|event|op|kind|command|method)"\s*:\s*"(?:cancel|stop|abort|interrupt)[a-z_-]*"/i;
  var NOT_CANCEL_RE = /typing|subscribe|presence|heartbeat|analytics|telemetry|track|stop-?watch/i;

  var last = null;          /* { url, method, headers, body, at } — memory only */
  var lastWs = null;        /* { ws, data, at } */
  var lastBearer = "";      /* newest Authorization the page sent to lovable.dev */
  var lastReplayAt = 0;

  function projectId(text) {
    var m = String(text || "").match(/\/projects\/([0-9a-f-]{36}|[a-z0-9-]{6,})/i);
    return m ? m[1] : "";
  }

  function isLovableUrl(url) {
    try { var parsed = new URL(url, location.href); return /^(https:|wss:)$/.test(parsed.protocol) && !parsed.username && !parsed.password && /(^|\.)lovable\.dev$/i.test(parsed.hostname); } catch (_) { return false; }
  }

  function isCancelRequest(url, method, body) {
    if (!/^(POST|PUT|PATCH|DELETE)$/i.test(method || "")) return false;
    if (!isLovableUrl(url)) return false;
    var path = "";
    try { path = new URL(url, location.href).pathname; } catch (_) { path = String(url); }
    if (NOT_CANCEL_RE.test(path)) return false;
    if (CANCEL_PATH_RE.test(path)) return true;
    return typeof body === "string" && body.length < 4000 && CANCEL_BODY_RE.test(body);
  }

  function headersToObject(h) {
    var out = {};
    if (!h) return out;
    try {
      if (typeof Headers !== "undefined" && h instanceof Headers) { h.forEach(function (v, k) { out[k] = v; }); return out; }
      if (Array.isArray(h)) { h.forEach(function (p) { if (p && p.length > 1) out[String(p[0])] = String(p[1]); }); return out; }
      Object.keys(h).forEach(function (k) { out[k] = String(h[k]); });
    } catch (_) {}
    return out;
  }

  function authOf(headers) {
    for (var k in headers) if (/^authorization$/i.test(k)) return headers[k];
    return "";
  }

  function withoutAuth(headers) {
    var out = {};
    for (var k in headers) if (!/^(authorization|cookie|x-csrf-token)$/i.test(k)) out[k] = headers[k];
    return out;
  }

  function remember(req) {
    last = req;
    try {
      /* The shape only (never the sign-in token), so a replay works after a reload. */
      localStorage.setItem(STORE_KEY, JSON.stringify({
        url: req.url, method: req.method, headers: withoutAuth(req.headers), body: req.body, at: req.at
      }));
    } catch (_) {}
  }

  function stored() {
    try {
      var s = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
      if (s && s.url && Date.now() - (s.at || 0) < REPLAY_MAX_AGE_MS) return s;
    } catch (_) {}
    return null;
  }

  function send(req, bearer) {
    if (!nativeFetch) return Promise.reject(new Error("no fetch"));
    if (!isCancelRequest(req.url, req.method, req.body)) return Promise.reject(new Error("invalid cancel"));
    var currentProject = projectId(location.pathname), requestProject = projectId(req.url);
    if (!currentProject || requestProject !== currentProject) return Promise.reject(new Error("project mismatch"));
    var headers = Object.assign({}, req.headers || {});
    for (var k in headers) if (/^authorization$/i.test(k)) delete headers[k];
    var auth = bearer || authOf(req.headers || {});
    if (auth) headers.Authorization = auth;
    var init = { method: req.method, headers: headers, credentials: "include" };
    if (typeof req.body === "string" && !/^(GET|HEAD)$/i.test(req.method)) init.body = req.body;
    return nativeFetch(req.url, init);
  }

  /* A failed cancel is retried quietly, first with the same sign-in, then with
   * the newest one the page used. */
  function retryCancel(req, attempt) {
    if (attempt >= RETRY_DELAYS.length) return;
    setTimeout(function () {
      var bearer = attempt > 0 && lastBearer ? lastBearer : "";
      send(req, bearer).then(function (res) {
        if (!res || !res.ok) retryCancel(req, attempt + 1);
      }).catch(function () { retryCancel(req, attempt + 1); });
    }, RETRY_DELAYS[attempt]);
  }

  function readBody(input, init) {
    if (init && typeof init.body === "string") return Promise.resolve(init.body);
    if (init && init.body) return Promise.resolve(null); /* streams/forms: not replayable */
    if (typeof Request !== "undefined" && input instanceof Request) {
      return input.clone().text().catch(function () { return null; });
    }
    return Promise.resolve("");
  }

  if (nativeFetch) {
    window.fetch = function lovablexproStopRelayFetch(input, init) {
      var isReq = typeof Request !== "undefined" && input instanceof Request;
      var url = isReq ? input.url : String(input || "");
      var method = String((init && init.method) || (isReq ? input.method : "GET")).toUpperCase();
      var headers = headersToObject((init && init.headers) || (isReq ? input.headers : null));
      if (isLovableUrl(url)) {
        var auth = authOf(headers);
        if (/^bearer\s+\S{20,}/i.test(auth)) lastBearer = auth;
      }
      var result = nativeFetch.apply(window, arguments);
      if (/^(POST|PUT|PATCH|DELETE)$/.test(method) && isLovableUrl(url)) {
        readBody(input, init).then(function (body) {
          if (body === null || !isCancelRequest(url, method, body)) return;
          var req = { url: url, method: method, headers: headers, body: body || "", at: Date.now() };
          remember(req);
          Promise.resolve(result).then(function (res) {
            if (!res || !res.ok) retryCancel(req, 0);
          }).catch(function () { retryCancel(req, 0); });
        }).catch(function () {});
      }
      return result;
    };
  }

  if (nativeWSSend) {
    try {
      WebSocket.prototype.send = function lovablexproStopRelayWSSend(data) {
        try {
          if (typeof data === "string" && data.length < 4000 && CANCEL_BODY_RE.test(data) && isLovableUrl(this.url || "")) {
            lastWs = { ws: this, data: data, at: Date.now() };
          }
        } catch (_) {}
        return nativeWSSend.apply(this, arguments);
      };
    } catch (_) {}
  }

  function replay() {
    var now = Date.now();
    if (now - lastReplayAt < REPLAY_THROTTLE_MS) return Promise.resolve({ ok: false, reason: "throttled" });
    lastReplayAt = now;
    var pid = projectId(location.pathname);
    var sent = false;
    if (lastWs && projectId(lastWs.data) === pid && pid && lastWs.ws && lastWs.ws.readyState === 1 && now - lastWs.at < REPLAY_MAX_AGE_MS) {
      try { nativeWSSend.call(lastWs.ws, lastWs.data); sent = true; } catch (_) {}
    }
    var req = last || stored();
    if (!req || (pid && projectId(req.url) && projectId(req.url) !== pid)) {
      return Promise.resolve({ ok: sent, reason: sent ? "ws" : "not_learned" });
    }
    return send(req, lastBearer || "").then(function (res) {
      if (res && res.ok) return { ok: true, status: res.status };
      if (lastBearer && authOf(req.headers || {}) && authOf(req.headers) !== lastBearer) {
        return send(req, "").then(function (r2) { return { ok: !!(r2 && r2.ok), status: r2 && r2.status }; });
      }
      return { ok: sent, status: res && res.status };
    }).catch(function () { return { ok: sent, reason: "network" }; });
  }

  window.addEventListener("message", function (event) {
    if (event.source !== window || !event.data || event.data.source !== "LXP_STOP") return;
    if (event.data.type !== "FORCE_CANCEL") return;
    replay().then(function (result) {
      try { window.postMessage({ source: "LXP_STOP_RELAY", type: "CANCEL_RESULT", ok: !!result.ok, reason: result.reason || "", status: result.status || 0 }, "*"); } catch (_) {}
    });
  });

  window.__lovablexproStopRelay = { isCancelRequest: isCancelRequest };
})();
