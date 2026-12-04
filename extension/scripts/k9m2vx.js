/**
 * FoxGEN Pro service worker bridge
 * - License + control against https://zokysvx.lovable.app
 * - Fail-closed authorize-send (one-time sendToken)
 * - Heartbeat recheck (expire / ban / revoke / lock)
 * - Inject freeze scripts ONLY when licensed
 * Freeze script paths unchanged.
 */


const LOCK_FLAG_KEY = "zokys_extension_locked";
const FOXGEN_POOL_WORKER_URL_CONST = "https://shiny-star-dc3a.abdul10mani20.workers.dev/switch";
const LOCK_MSG_KEY = "zokys_lock_message";
const THEME_KEY = "zokys_remote_theme";
const FEATURES_KEY = "zokys_remote_features";

const ZOKYS_BASE = "https://zokysvx.lovable.app";
const TRIVIS_API = "https://happy-little101.lovable.app/api/public/v1/licenses";
const TRIVIS_API_FALLBACK = TRIVIS_API;
const HL_PRODUCT_ID = "browser-extension-core";

/**
 * Happy Little API adapter.
 * HL shape:  POST { operation, licenseKey, productIdentifier, deviceIdentifier }
 *            → { valid, status, expiresAt }
 * FoxGEN wants: { ok, session, expires_at, user_name, ... }
 *
 * @param {"activate"|"check"} operation
 * @param {string} key         uppercased license key
 * @param {string} deviceId    device hash / id string
 * @param {string} name        user display name (not sent to HL, used locally)
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ok:boolean, session?:string, expires_at?:string|null, user_name?:string, error?:string}>}
 */
async function callHappyLittleValidate(operation, key, deviceId, name, signal) {
  const body = JSON.stringify({
    operation: operation,
    licenseKey: key,
    productIdentifier: HL_PRODUCT_ID,
    deviceIdentifier: deviceId
  });
  const opts = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body
  };
  if (signal) opts.signal = signal;
  const resp = await fetch(TRIVIS_API, opts);
  const data = await resp.json().catch(() => null);
  if (!data) return { ok: false, error: "HTTP " + resp.status };
  if (resp.status === 429) return { ok: false, error: "Too many attempts — wait and retry" };
  if (!data.valid) {
    const reason = (data.status === "rate_limited")  ? "Too many attempts — wait and retry"
                 : (data.status === "revoked")        ? "License revoked"
                 : (data.status === "expired")        ? "License expired"
                 : (data.status === "device_limit")   ? "Device limit reached"
                 : (data.status === "not_found")      ? "Invalid license key"
                 : (data.status === "wrong_product")  ? "Invalid license key"
                 : (data.status || "Invalid key");
    return { ok: false, error: reason };
  }
  return {
    ok: true,
    session: "hl_sess_" + Date.now(),
    expires_at: data.expiresAt || null,
    user_name: name || "FoxGEN Pro User"
  };
}
const EXTENSION_STATUS_API = ZOKYS_BASE + "/api/public/extension-status";
const EXTENSION_STATUS_API_FALLBACK = ZOKYS_BASE + "/api/extension-status";
const SWITCH_API = ZOKYS_BASE + "/api/public/switch-account";
const SWITCH_API_FALLBACK = ZOKYS_BASE + "/api/switch-account";
const AUTHORIZE_SEND_API = ZOKYS_BASE + "/api/public/authorize-send";
const REPORT_OUTCOME_API = ZOKYS_BASE + "/api/public/report-outcome";
const METHOD_BUNDLE_API = ZOKYS_BASE + "/api/public/method-bundle";
const CONSUME_SEND_API = ZOKYS_BASE + "/api/public/consume-send";
const HEARTBEAT_API = ZOKYS_BASE + "/api/public/heartbeat";
const HEARTBEAT_API_FALLBACK = ZOKYS_BASE + "/api/heartbeat";
const OTA_DOWNLOAD_API = ZOKYS_BASE + "/api/public/ota-download";
const OTA_DOWNLOAD_API_FALLBACK = ZOKYS_BASE + "/api/ota-download";
/* Accept ZOKYS-XXXX-XXXX-XXXX and legacy TRIVIS-XXXX-XXXX */
/* Custom prefix: PREFIX-XXXX-XXXX-XXXX */
const KEY_RE = /^[A-Z0-9_]{2,24}(?:-[A-Z0-9]{2,16}){1,5}$/i;
const TOKEN_KEY = "trivis_license_key";
const OK_KEY = "trivis_lic_ok";
const SESSION_KEY = "trivis_lic_session";
const NAME_KEY = "trivis_user_name";
const EXP_KEY = "trivis_lic_expires";
const DEVICE_KEY = "trivis_device_id";
const LAST_CHECK_KEY = "trivis_last_recheck";

const HEARTBEAT_ALARM = "trivis_license_heartbeat";
const HEARTBEAT_MINUTES = 1;

/* Re-injection after navigation or a switch runs only the modern Eklas router.
 * The legacy obfuscated method scripts raced the single send pipeline. */
const ZOKYS_FREEZE_MAIN = ["scripts/content/license-client.js", "scripts/content/zokys-pool-fetch-patch.js"];
const ZOKYS_FREEZE_ISOLATED = [];
const FREEZE_SCRIPTS_MAIN = ZOKYS_FREEZE_MAIN;
const FREEZE_SCRIPTS_ISOLATED = ZOKYS_FREEZE_ISOLATED;

async function getMethodMode() {
  return "zokys";
}

async function setMethodMode(_mode) {
  return "zokys";
}

function deviceId() {
  return new Promise((resolve) => {
    chrome.storage.local.get([DEVICE_KEY], (r) => {
      if (r[DEVICE_KEY]) return resolve(r[DEVICE_KEY]);
      let id = "tv_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
      try {
        const arr = new Uint8Array(16);
        crypto.getRandomValues(arr);
        id =
          "tv_" +
          Array.from(arr)
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("")
            .slice(0, 24);
      } catch (_) {}
      chrome.storage.local.set({ [DEVICE_KEY]: id }, () => resolve(id));
    });
  });
}


async function applyRemoteControl(data) {
  if (!data || typeof data !== "object") return;
  try {
    const patch = {};
    if (typeof data.extension_locked === "boolean") {
      patch[LOCK_FLAG_KEY] = data.extension_locked;
      patch[LOCK_MSG_KEY] = data.lock_message || "";
    }
    if (data.theme) patch[THEME_KEY] = data.theme;
    if (data.features) patch[FEATURES_KEY] = data.features;
    if (Object.keys(patch).length) await chrome.storage.local.set(patch);
  } catch (_) {}
}

async function isLicensed() {
  const r = await chrome.storage.local.get([OK_KEY, TOKEN_KEY, EXP_KEY, LOCK_FLAG_KEY]);
  if (!(r[OK_KEY] === true || r[OK_KEY] === "1") || !r[TOKEN_KEY]) return false;
  if (r[LOCK_FLAG_KEY] === true) return false;
  if (r[EXP_KEY]) {
    const t = Date.parse(r[EXP_KEY]);
    if (!Number.isFinite(t) || Date.now() >= t) {
      await clearLicense();
      return false;
    }
  }
  return true;
}

async function clearLicense() {
  await chrome.storage.local.remove([
    TOKEN_KEY,
    OK_KEY,
    SESSION_KEY,
    NAME_KEY,
    EXP_KEY,
    LAST_CHECK_KEY
  ]);
}

/**
 * Server recheck using stored key + device.
 * Persistent login stays until server says invalid OR local expiry.
 * Network fail → keep current session (no false logout offline).
 */
async function revalidateFromServer() {
  const r = await chrome.storage.local.get([TOKEN_KEY, NAME_KEY, OK_KEY, EXP_KEY]);
  if (!(r[OK_KEY] === true || r[OK_KEY] === "1") || !r[TOKEN_KEY]) {
    return { ok: false, reason: "no_session" };
  }

  // Local expiry first
  if (r[EXP_KEY]) {
    const t = Date.parse(r[EXP_KEY]);
    if (!Number.isFinite(t) || Date.now() >= t) {
      await clearLicense();
      return { ok: false, reason: "expired" };
    }
  }

  const key = String(r[TOKEN_KEY]).trim().toUpperCase();
  if (!KEY_RE.test(key)) {
    await clearLicense();
    return { ok: false, reason: "bad_key" };
  }

  try {
    const dev = await deviceId();
    const name = String(r[NAME_KEY] || "FoxGEN Pro User").slice(0, 64);

    let data;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      try {
        data = await callHappyLittleValidate("check", key, dev, name, ctrl.signal);
      } finally {
        clearTimeout(timer);
      }
    } catch (_) {
      data = null;
    }

    // Explicit invalid from server → kill session (ban / revoke / device limit)
    if (data && !data.ok) {
      await clearLicense();
      return {
        ok: false,
        reason: "revoked",
        error: data.error || "License revoked"
      };
    }

    // Network / parse fail → keep session (offline safe)
    if (!data) {
      await chrome.storage.local.set({ [LAST_CHECK_KEY]: Date.now() });
      return { ok: true, reason: "network_keep" };
    }

    // Server OK — refresh expiry / name if provided
    const patch = { [LAST_CHECK_KEY]: Date.now(), [OK_KEY]: true };
    if (data.expires_at) patch[EXP_KEY] = data.expires_at;
    if (data.user_name) patch[NAME_KEY] = data.user_name;
    if (data.session) patch[SESSION_KEY] = data.session;
    await chrome.storage.local.set(patch);

    return {
      ok: true,
      reason: "revalidated",
      expires_at: data.expires_at || r[EXP_KEY] || null,
      name: data.user_name || r[NAME_KEY] || null
    };
  } catch (_) {
    // Offline / abort → keep session
    return { ok: true, reason: "network_keep" };
  }
}

function isLovableProjectUrl(url) {
  try {
    // Only project workspace — never dashboard/home (freeze breaks project list + slows SPA)
    return /https:\/\/([a-z0-9-]+\.)?lovable\.dev\/projects\/[a-zA-Z0-9_-]+/i.test(String(url || ""));
  } catch (_) {
    return false;
  }
}

async function injectFreezeIntoTab(tabId, tabUrl) {
  try {
    if (tabUrl && !isLovableProjectUrl(tabUrl)) return;
    if (!tabUrl) {
      try {
        const t = await chrome.tabs.get(tabId);
        if (!t || !isLovableProjectUrl(t.url || "")) return;
      } catch (_) {
        return;
      }
    }
  } catch (_) {
    return;
  }

  try {
    const chk = await chrome.scripting.executeScript({
      target: { tabId, allFrames: false },
      world: "MAIN",
      func: function () {
        return !!window.__ZOKYS_FREEZE_INJECTED__;
      }
    });
    if (chk && chk[0] && chk[0].result === true) return;
  } catch (_) {}

  await new Promise((r) => setTimeout(r, 400));

  try {
    const chk2 = await chrome.scripting.executeScript({
      target: { tabId, allFrames: false },
      world: "MAIN",
      func: function () {
        return !!window.__ZOKYS_FREEZE_INJECTED__;
      }
    });
    if (chk2 && chk2[0] && chk2[0].result === true) return;
  } catch (_) {}

  // Mark BEFORE inject so parallel onUpdated cannot double-run
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: false },
      world: "MAIN",
      func: function () {
        try {
          window.__ZOKYS_FREEZE_INJECTED__ = true;
        } catch (e) {}
      }
    });
  } catch (_) {}

  /* Re-inject always uses stable FoxGEN Pro pack (hub switch deprecated for reliability) */
  const mode = "zokys";
  const mainFiles = ZOKYS_FREEZE_MAIN;
  const isoFiles = ZOKYS_FREEZE_ISOLATED;

  try {
    for (const file of mainFiles) {
      await chrome.scripting.executeScript({
        target: { tabId, allFrames: false },
        files: [file],
        world: "MAIN"
      });
    }
  } catch (_) {}

  try {
    if (isoFiles && isoFiles.length) {
      await chrome.scripting.executeScript({
        target: { tabId, allFrames: false },
        files: isoFiles,
        world: "ISOLATED"
      });
    }
  } catch (_) {}

  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: false },
      files: ["scripts/content/zokys-label-main.js"],
      world: "MAIN"
    });
  } catch (_) {}

  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: false },
      world: "MAIN",
      func: function () {
        try {
          window.__TRIVIS_LICENSED__ = true;
          window.__ZOKYS_LICENSED__ = true;
        } catch (e) {}
      }
    });
  } catch (_) {}
}


async function injectFreezeAllLovableTabs() {
  const ok = await isLicensed();
  if (!ok) return;
  try {
    const tabs = await chrome.tabs.query({
      url: ["https://lovable.dev/projects/*", "https://*.lovable.dev/projects/*"]
    });
    for (const tab of tabs) {
      if (tab.id && isLovableProjectUrl(tab.url || "")) {
        await injectFreezeIntoTab(tab.id, tab.url);
      }
    }
  } catch (_) {}
}

/* Inject pool fetch patch into any lovable tab — no license required */
async function injectPoolPatchIntoTab(tabId) {
  try {
    const already = await chrome.scripting.executeScript({
      target: { tabId, allFrames: false },
      world: "MAIN",
      func: function () { return !!window.__zokysFetchPatch6__; }
    });
    if (already && already[0] && already[0].result === true) return;
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: false },
      world: "MAIN",
      files: ["scripts/content/license-client.js", "scripts/content/zokys-pool-fetch-patch.js"]
    });
  } catch (_) {}
}

async function injectPoolPatchAllLovableTabs() {
  try {
    const tabs = await chrome.tabs.query({
      url: ["https://lovable.dev/*", "https://*.lovable.dev/*"]
    });
    for (const tab of tabs) {
      if (tab.id) await injectPoolPatchIntoTab(tab.id);
    }
  } catch (_) {}
}

function scheduleHeartbeat() {
  try {
    chrome.alarms.create(HEARTBEAT_ALARM, {
      delayInMinutes: 1,
      periodInMinutes: HEARTBEAT_MINUTES
    });
  } catch (_) {}
}



async function clearLovableSession() {
  try {
    const all = await chrome.cookies.getAll({});
    for (const c of all) {
      const host = (c.domain || "").replace(/^\./, "");
      if (!/lovable\.dev$/i.test(host) && host !== "lovable.dev") continue;
      try {
        const url = "https://" + host + (c.path || "/");
        await chrome.cookies.remove({ url: url, name: c.name });
        if (c.storeId) {
          await chrome.cookies.remove({ url: url, name: c.name, storeId: c.storeId });
        }
      } catch (_) {}
    }
  } catch (_) {}
  // Common auth cookie names explicit wipe
  const names = [
    "sb-access-token",
    "sb-refresh-token",
    "lovable-session",
    "lovable-session-id",
    "__session",
    "session"
  ];
  for (const name of names) {
    for (const host of ["lovable.dev", "www.lovable.dev"]) {
      try {
        await chrome.cookies.remove({ url: "https://" + host + "/", name: name });
      } catch (_) {}
    }
  }
}


/* ── Supabase / Lovable constants ─────────────────────────────────────────── */
const ZOKYS_SUPABASE_URL   = "https://hdwacqhkfxledujodhft.supabase.co";
const ZOKYS_SUPABASE_ANON  = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhkd2FjcWhrZnhsZWR1am9kaGZ0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg0NTc5NjMsImV4cCI6MjEwNDAzMzk2M30.mQFUK_Y2SRLPX1g7MYt6jTgLHMmGKPQB-eleT8rKqeU";

/* Sign in pool account via Supabase REST — returns { access_token, refresh_token, user } or null */
async function supabaseSignIn(email, password) {
  try {
    const res = await fetch(`${ZOKYS_SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": ZOKYS_SUPABASE_ANON,
        "Authorization": `Bearer ${ZOKYS_SUPABASE_ANON}`
      },
      body: JSON.stringify({ email, password })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      console.warn("[FoxGEN] supabaseSignIn failed:", res.status, err.error_description || err.msg || err.error);
      return null;
    }
    return await res.json();
  } catch (e) {
    console.warn("[FoxGEN] supabaseSignIn error:", e.message);
    return null;
  }
}

/* Get project UUID from a lovable project URL or invite URL */
function extractProjectId(url) {
  if (!url) return null;
  const m = String(url).match(/projects\/([0-9a-fA-F-]{36})/i);
  return m ? m[1] : null;
}

/* Get the current main account's Firebase ID token from lovable.dev tabs.
 * Lovable stores session in:
 *   localStorage["__ql_lovable_token"] — the current Firebase ID token
 *   IndexedDB firebaseLocalStorageDb → stsTokenManager.accessToken
 */
async function getMainAccountToken() {
  try {
    const tabs = await chrome.tabs.query({ url: ["https://lovable.dev/*"] });
    for (const tab of tabs) {
      if (!tab.id || /login|signin|auth/i.test(tab.url || "")) continue;
      try {
        const results = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          world: "MAIN",
          func: () => {
            /* Try __ql_lovable_token first (fastest) */
            const tok = localStorage.getItem("__ql_lovable_token");
            if (tok && tok.length > 20) return tok;

            /* Fallback: read from firebaseLocalStorageDb IndexedDB */
            return new Promise((resolve) => {
              try {
                const req = indexedDB.open("firebaseLocalStorageDb");
                req.onsuccess = e => {
                  const db = e.target.result;
                  try {
                    const tx    = db.transaction("firebaseLocalStorage", "readonly");
                    const store = tx.objectStore("firebaseLocalStorage");
                    const all   = store.getAll();
                    all.onsuccess = () => {
                      for (const item of all.result || []) {
                        const at = item.value && item.value.stsTokenManager && item.value.stsTokenManager.accessToken;
                        if (at) { resolve(at); return; }
                      }
                      resolve(null);
                    };
                    all.onerror = () => resolve(null);
                  } catch(_) { resolve(null); }
                };
                req.onerror = () => resolve(null);
              } catch(_) { resolve(null); }
            });
          }
        });
        const tok = results && results[0] && results[0].result;
        if (tok) return tok;
      } catch(_) {}
    }
  } catch(_) {}
  const s = await chrome.storage.local.get(["zokys_main_access_token"]);
  return s.zokys_main_access_token || null;
}

/* Add pool account to project as collaborator using main account's token + project UUID */
async function addPoolToProject(projectId, poolEmail, mainToken) {
  if (!projectId || !poolEmail || !mainToken) return { ok: false, reason: "missing args" };
  try {
    /* Try Lovable's share/invite API endpoints */
    const endpoints = [
      { url: `https://api.lovable.dev/v1/projects/${projectId}/collaborators`, method: "POST" },
      { url: `https://api.lovable.dev/projects/${projectId}/invite`, method: "POST" },
      { url: `${ZOKYS_SUPABASE_URL}/rest/v1/project_collaborators`, method: "POST", supabase: true }
    ];
    for (const ep of endpoints) {
      try {
        const headers = {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${mainToken}`
        };
        if (ep.supabase) {
          headers["apikey"] = ZOKYS_SUPABASE_ANON;
        }
        const body = ep.supabase
          ? JSON.stringify({ project_id: projectId, email: poolEmail, role: "editor" })
          : JSON.stringify({ email: poolEmail, role: "editor" });
        const res = await fetch(ep.url, { method: ep.method, headers, body });
        if (res.ok || res.status === 201 || res.status === 204) {
          console.log(`[FoxGEN] addPoolToProject OK via ${ep.url}`);
          return { ok: true };
        }
        console.warn(`[FoxGEN] addPoolToProject ${ep.url} → ${res.status}`);
      } catch(_) {}
    }
    return { ok: false, reason: "all invite endpoints failed" };
  } catch(e) {
    return { ok: false, reason: e.message };
  }
}

/* Accept project invite by navigating a tab to the invite URL as the pool account.
 *
 * HOW LOVABLE INVITES WORK:
 *   "Share link" mode → URL like lovable.dev/projects/<uuid>?token=<x> or /invite/<x>
 *   When a logged-in user VISITS that URL in the browser, Lovable's React SPA
 *   auto-accepts the invite immediately — no email click needed.
 *
 *   "Email invite" mode → requires clicking the link from the email.
 *   We handle this with autoInvitePoolEmail() + the pool JWT already injected
 *   means the pool account IS logged in on the tab, so visiting the invite URL works.
 *
 * Strategy:
 *   1. Pool JWT is already in localStorage on all lovable tabs (injectPoolSessionToLocalStorage done)
 *   2. Open invite URL in a NEW hidden tab — pool account is logged in, SPA accepts invite
 *   3. Close the tab after 4s (enough for SPA to process)
 */
/* Emails from the Worker, Share dialog and Lovable errors may differ only in case. */
function sameAccountEmail(a, b) {
  const left = String(a || "").trim().toLowerCase();
  return Boolean(left) && left === String(b || "").trim().toLowerCase();
}

/* Token of the account that is still selected, or "" after a restore or newer switch.
 * Compared by account, so a same-account renewal never aborts the original flow. */
async function selectedPoolToken(email) {
  const cur = await chrome.storage.local.get(["zokys_pool_access_token", "zokys_pool_token_email"]);
  return cur.zokys_pool_access_token && sameAccountEmail(cur.zokys_pool_token_email, email) ? cur.zokys_pool_access_token : "";
}

function timedFetch(url, init, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return fetch(url, Object.assign({}, init, { signal: ctrl.signal })).finally(() => clearTimeout(timer));
}

async function acceptInviteAsPool(projectIdOrUrl, poolToken) {
  if (!projectIdOrUrl) return false;

  let projectId = projectIdOrUrl;
  const match = String(projectIdOrUrl).match(/projects\/([0-9a-fA-F-]{36})/i);
  if (match) projectId = match[1];

  console.log(`[FoxGEN] acceptInviteAsPool running for project: ${projectId}`);

  // Strategy A: Direct PUT to Lovable API from Chrome extension background worker
  try {
    const res = await timedFetch(`https://api.lovable.dev/projects/${projectId}/collaborators/accept-invite`, {
      method: "PUT",
      headers: {
        "Authorization": `Bearer ${poolToken}`,
        "Content-Type": "application/json",
        "Origin": "https://lovable.dev",
        "Referer": "https://lovable.dev/",
      },
      body: JSON.stringify({}),
    }, 10000);
    console.log(`[FoxGEN] acceptInviteAsPool direct API status: ${res.status}`);
    if (res.ok) return true;
  } catch (err) {
    console.warn("[FoxGEN] acceptInviteAsPool direct fetch error:", err.message);
  }

  // Strategy B: Fallback to Cloudflare Worker /accept endpoint
  try {
    const workerRes = await timedFetch("https://shiny-star-dc3a.abdul10mani20.workers.dev/accept", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId, poolToken }),
    }, 15000);
    const data = await workerRes.json().catch(() => ({}));
    console.log("[FoxGEN] acceptInviteAsPool worker fallback status:", workerRes.status);
    return Boolean(workerRes.ok && data && data.ok !== false && data.accepted !== false && (data.ok === true || data.accepted === true));
  } catch (err) {
    console.error("[FoxGEN] acceptInviteAsPool worker fallback error:", err.message);
    return false;
  }
}

/* ── getLovableSessionToken — read Lovable session JWT from browser cookies ─
 * Cookies are NOT HttpOnly — readable via chrome.cookies API in SW.
 * Returns the first eyJ... cookie value or null.                            */
async function getLovableSessionToken() {
  const cookieNames = [
    "lovable-session-id.id",
    "lovable-session-id.custom",
    "lovable-session-id.refresh"
  ];
  for (const name of cookieNames) {
    try {
      const cookie = await chrome.cookies.get({ url: "https://lovable.dev", name });
      if (cookie && cookie.value && cookie.value.startsWith("eyJ")) {
        return cookie.value;
      }
    } catch (_) {}
  }
  return null;
}

async function executeAccountSwitch(inviteUrl) {
  if (!await isLicensed()) return { ok: false, error: "not_licensed" };
  /* ── FoxGEN Pro Pool Switch v3 ───────────────────────────────────────────────
   * Architecture (same as LastZone's VPS approach, but using CF Worker):
   *
   *   CF Worker does supabase sign-in SERVER-SIDE → returns full JWT session
   *   Extension injects JWT directly into localStorage on the active lovable tab
   *   → Lovable app picks up the new session immediately (no page reload needed)
   *   → pool fetch patch intercepts AI calls and injects pool Bearer token
   *   → main account sends invite to pool email via Lovable API
   *   → pool JWT used to accept the invite via REST (no DOM, no bg tab)
   *
   * Fallback (if CF worker can't get JWT):
   *   Worker returns {fallback: true, email, password}
   *   Extension falls back to bg tab DOM login
   * ──────────────────────────────────────────────────────────────────────── */

  const FOXGEN_POOL_WORKER_URL = "https://shiny-star-dc3a.abdul10mani20.workers.dev/switch";
  const POOL_DEFAULT_PASS = "Abdulmani15";

  const devId = await deviceId();
  const prevPool = await chrome.storage.local.get(["zokys_last_pool_email"]);
  const exclude_email = String(prevPool.zokys_last_pool_email || "").trim();

  /* Never default to lovable.dev/ — keep inviteUrl as-is or null */
  const targetUrl = inviteUrl || null;
  const projectId = targetUrl ? extractProjectId(targetUrl) : null;

  /* ── Step 1: call CF worker — pass invite_url so worker can accept it ── */
  let poolData = null;
  let poolStatus = 0;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    let poolResp;
    try {
      /* Also get current tab's projectId if inviteUrl doesn't carry one */
      let currentProjectId = projectId || "";
      if (!currentProjectId) {
        try {
          let tabs = await chrome.tabs.query({ active: true, currentWindow: true });
          if (!tabs || !tabs.length) tabs = await chrome.tabs.query({ active: true });
          if (!tabs || !tabs.length) tabs = await chrome.tabs.query({});
          const activeUrl = (tabs && tabs[0] && tabs[0].url) || "";
          const projMatch = activeUrl.match(/projects\/([0-9a-fA-F-]{36})/i);
          if (projMatch) currentProjectId = projMatch[1];
        } catch (_) {}
      }

      const licKey = String(((await chrome.storage.local.get([TOKEN_KEY])) || {})[TOKEN_KEY] || "").trim();
      poolResp = await fetch(FOXGEN_POOL_WORKER_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          exclude_email,
          excludeEmail:  exclude_email,
          device_id:     devId,
          deviceId:      devId,
          invite_url:    targetUrl || "",
          inviteUrl:     targetUrl || "",
          projectId:     currentProjectId,
          project_id:    currentProjectId,
          license_key:   licKey,
          licenseKey:    licKey,
        }),
        signal: ctrl.signal
      });
    } finally {
      clearTimeout(timer);
    }
    poolStatus = poolResp.status;
    poolData = await poolResp.json().catch(() => null);
  } catch (e) {
    return { ok: false, error: e.name === "AbortError" ? "Pool worker timeout" : "Pool worker error: " + String(e.message || e) };
  }

  if (!poolData) return { ok: false, error: "Pool worker returned empty response." };
  /* Worker said no (no switches left / license refused): stop before any session change. */
  if (poolStatus >= 400 || poolData.ok === false) {
    let msg = String(poolData.message || poolData.error || "Switch not allowed.");
    const next = Date.parse(poolData.next_switch_available_at || poolData.nextResetAt || (poolData.quota && poolData.quota.nextResetAt) || "");
    if (poolStatus === 429 && Number.isFinite(next)) msg = "No switches available. Next switch resets at " + new Date(next).toLocaleString([], { hour: "numeric", minute: "2-digit", month: "short", day: "numeric" }) + ".";
    return { ok: false, error: msg, quota_exhausted: poolStatus === 429 };
  }

  const email    = String(poolData.email || "").trim();
  const password = String(poolData.password || POOL_DEFAULT_PASS).trim();

  if (!email) return { ok: false, error: "Pool worker did not return an email address." };

  /* Only set zokys_switch_pending for fallback path (no id_token).
   * Fast path (id_token returned) uses FOXGEN_TOKEN_READY — no DOM login needed. */
  await chrome.storage.local.set({
    zokys_switch_email: email,
    zokys_invite_url: targetUrl || "",
    zokys_switch_at: Date.now(),
    zokys_last_pool_email: email,
    zokys_bg_tab_mode: false
  });

  /* ── FAST PATH: CF worker returned fresh Firebase ID token ──────────── */
  if (poolData.ok === true && poolData.id_token) {
    const poolToken     = poolData.id_token;       // Firebase ID token
    const poolRefresh   = poolData.refresh_token || "";
    const poolExpiry    = poolData.expires_at || (Math.floor(Date.now() / 1000) + 3600);
    const poolUserEmail = poolData.email || email;
    const poolUserId    = poolData.uid   || "";
    console.log("[FoxGEN] Pool Firebase ID token obtained for:", poolUserEmail);

    /* Store pool session in extension storage — used by fetch patch to route
     * AI calls through pool credits. We do NOT inject into main tab localStorage
     * because that would log the main account out. Instead we open a hidden bg tab,
     * inject pool JWT only into THAT tab, then navigate it to the project URL.
     * "Anyone with link can edit" is already ON → Lovable adds pool automatically. */
    await globalThis.LXMainAccount.capture();
    await chrome.storage.local.set({
      zokys_pool_access_token:  poolToken,
      zokys_pool_refresh_token: poolRefresh,
      zokys_pool_token_expiry:  poolExpiry,
      zokys_pool_token_email:   poolUserEmail,
      zokys_pool_token_at:      Date.now(),
      zokys_pool_harvested_at:  Date.now(),
      zokys_switch_step:        "token_obtained",
      zokys_bg_tab_mode:        false
    });

    /* Steps 2-4 touch every open Lovable tab and can take several seconds.
     * Run them in the background so the reply reaches the page before the
     * message port can close (prevents "asynchronous response" errors). */
    const finalizeSwitch = async () => {
    /* ── Step 2: inject fetch patch on main tab so AI calls use pool credits ─
     * IMPORTANT: force-clear the v6 guard first so the patch reinjects fresh
     * and picks up the new pool token from chrome.storage.                    */
    try {
      const lovableTabs = await chrome.tabs.query({
        url: ["https://lovable.dev/*", "https://*.lovable.dev/*"]
      });
      for (const tab of lovableTabs) {
        if (!tab.id) continue;
        try {
          /* Clear the guard so injectPoolPatchIntoTab re-injects fresh */
          await chrome.scripting.executeScript({
            target: { tabId: tab.id, allFrames: false },
            world: "MAIN",
            func: function () {
              try {
                window.__zokysFetchPatch6385__ = false;
                window.__zokysFetchPatch6384__ = false;
                window.__zokysFetchPatch6383__ = false;
                window.__zokysFetchPatch6382__ = false;
                window.__zokysFetchPatch6381__ = false;
                window.__zokysFetchPatch639__  = false;
                window.__zokysFetchPatch6__    = false;
                window.__zokysFetchPatch5__    = false;
                window.__zokysFetchPatch1__    = false;
              } catch (_) {}
            }
          });
        } catch (_) {}
        await injectPoolPatchIntoTab(tab.id);
      }
    } catch (_) {}

    if (!await selectedPoolToken(poolUserEmail)) return;
    /* ── Step 3: invite pool as collaborator via DOM automation (Share dialog) ─
     *
     * Lovable has NO public REST API for adding collaborators — every guessed
     * endpoint returns 404 / 405.  Instead we send a message to the active tab
     * and let trivis-vx-bar.js open the native Share panel, inject the pool
     * email via React-compatible synthetic events, click Invite, then enable
     * "Anyone with the link can edit" so the pool account has instant access.
     * ────────────────────────────────────────────────────────────────────── */
    try {
      console.log("[FoxGEN] Triggering DOM invite automation for pool:", poolUserEmail);
      const lovableTabs = await chrome.tabs.query({ url: ["https://lovable.dev/projects/*"] });
      for (const t of lovableTabs) {
        if (!t.id) continue;
        try {
          chrome.tabs.sendMessage(t.id, {
            type:      "ZOKYS_AUTO_INVITE_POOL",
            poolEmail: poolUserEmail
          });
          console.log("[FoxGEN] ZOKYS_AUTO_INVITE_POOL sent to tab", t.id);
        } catch (_) {}
      }
    } catch (e) {
      console.warn("[FoxGEN] DOM invite dispatch error:", e.message);
    }

    if (!await selectedPoolToken(poolUserEmail)) return;
    /* ── Step 4: finish — clear pending, notify main tab ─────────────────── */
    await chrome.storage.local.set({
      zokys_switch_step:    "done",
      zokys_switch_pending: false,
      zokys_switch_shield:  false,
      zokys_switch_password: "",
      zokys_pending_invite_email: poolUserEmail
    });

    /* Tell main tab fetch patch is active (pool credits routing ON)
     * Send FOXGEN_TOKEN_READY so MAIN-world patch updates _poolToken and
     * triggers bootstrapLovableSession for real session cookies.           */
    try {
      const mainTabs = await chrome.tabs.query({ url: ["https://lovable.dev/projects/*"] });
      for (const t of mainTabs) {
        if (!t.id) continue;
        try {
          chrome.tabs.sendMessage(t.id, { type: "ZOKYS_POOL_TOKEN_READY" });
          const liveToken = await selectedPoolToken(poolUserEmail);
          if (!liveToken) return;
          /* Inject FOXGEN_TOKEN_READY into page via scripting so MAIN world fetch
           * patch receives it and calls bootstrapLovableSession immediately */
          chrome.scripting.executeScript({
            target: { tabId: t.id, allFrames: false },
            world: "MAIN",
            func: function (tok, em, uid) {
              window.postMessage({ type: "FOXGEN_TOKEN_READY", id_token: tok, email: em, uid: uid }, "*");
            },
            args: [liveToken, poolUserEmail, poolUserId]
          });
        } catch(_) {}
      }
    } catch(_) {}

    };
    finalizeSwitch().catch(function (e) {
      console.warn("[FoxGEN] background switch finalize error:", e && e.message);
      try { chrome.storage.local.set({ zokys_switch_pending: false, zokys_switch_shield: false }); } catch (_) {}
    });

    return { ok: true, email: poolUserEmail, targetUrl: targetUrl || "", cost: 0, method: "jwt_inject" };

  } else {
    /* ── CF worker did NOT return a valid id_token ───────────────────────── */
    /* Background-tab DOM login is removed: Lovable's Cloudflare Turnstile
     * and Castle anti-bot detection block automated logins in hidden tabs.
     * If the CF worker can't mint a token the switch simply fails clean.    */
    console.warn("[FoxGEN] CF worker returned no id_token — switch aborted.",
      poolData.error || poolData.fallback ? "(worker error/fallback)" : "");

    await chrome.storage.local.set({
      zokys_switch_pending: false,
      zokys_switch_shield:  false,
      zokys_bg_tab_mode:    false,
      zokys_switch_step:    "failed",
      zokys_switch_password: ""
    });

    return {
      ok:    false,
      error: "CF worker did not return a valid Firebase token. Switch aborted.",
      method: "none"
    };
  }
}

/* ── Inject pool JWT into localStorage on all open lovable tabs ──────────────
 * Builds the supabase auth token object Lovable expects and writes it.
 * Lovable reads sb-<ref>-auth-token from localStorage on every render.
 * Writing it makes the app think this pool account is the logged-in user.
 * The pool fetch patch is SEPARATE and handles routing AI calls to pool credits.
 * ──────────────────────────────────────────────────────────────────────────── */
async function injectPoolSessionToLocalStorage(accessToken, refreshToken, expiresAt, user) {
  /* The supabase project ref is extracted from the ANON key */
  const SUPABASE_REF = "hdwacqhkfxledujodhft";
  const storageKey   = `sb-${SUPABASE_REF}-auth-token`;

  /* Build supabase session object matching what Lovable stores */
  const sessionObj = {
    access_token:  accessToken,
    refresh_token: refreshToken || "",
    expires_at:    expiresAt,
    expires_in:    Math.max(0, expiresAt - Math.floor(Date.now() / 1000)),
    token_type:    "bearer",
    user:          user || {}
  };
  const sessionStr = JSON.stringify(sessionObj);

  try {
    const tabs = await chrome.tabs.query({
      url: ["https://lovable.dev/*", "https://*.lovable.dev/*"]
    });
    for (const tab of tabs) {
      if (!tab.id) continue;
      if (/login|signin|signup/i.test(tab.url || "")) continue;
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: false },
          world: "MAIN",
          func: function(key, val) {
            try {
              /* Write new pool session */
              localStorage.setItem(key, val);
              /* Also clear any stale supabase internal cache */
              for (var i = localStorage.length - 1; i >= 0; i--) {
                var k = localStorage.key(i);
                if (k && k !== key && /sb-.+-auth-token|supabase\.auth\.token/i.test(k)) {
                  localStorage.removeItem(k);
                }
              }
              /* Dispatch storage event so supabase client picks up the change */
              try {
                window.dispatchEvent(new StorageEvent("storage", {
                  key: key,
                  newValue: val,
                  storageArea: localStorage
                }));
              } catch(_) {}
              return true;
            } catch(e) {
              return false;
            }
          },
          args: [storageKey, sessionStr]
        });
        console.log("[FoxGEN] Injected pool session into localStorage for tab:", tab.id, tab.url);
      } catch(e) {
        console.warn("[FoxGEN] injectPoolSessionToLocalStorage failed for tab", tab.id, e.message);
      }
    }
  } catch(e) {
    console.warn("[FoxGEN] injectPoolSessionToLocalStorage error:", e.message);
  }
}



async function applyLockState(data) {
  if (!data || typeof data !== "object") return;
  const locked = data.extension_locked === true || data.extension_locked === "true" || data.extension_locked === 1;
  const msg = String(data.lock_message || "Extension is locked. Please contact the administrator.").trim();

  const manifestVer = ((chrome.runtime.getManifest && chrome.runtime.getManifest()) || {}).version || "";
  const latest =
    data.latest_version || data.latestVersion || data.ota_version || data.version || data.update_version || "";
  function versionParts(v) {
    return String(v || "")
      .replace(/^v/i, "")
      .split(/[^0-9]+/)
      .filter(Boolean)
      .map(function (n) {
        return parseInt(n, 10) || 0;
      });
  }
  function isOlderThan(current, latestV) {
    if (!current || !latestV) return false;
    if (String(current) === String(latestV)) return false;
    var a = versionParts(current);
    var b = versionParts(latestV);
    var len = Math.max(a.length, b.length);
    for (var i = 0; i < len; i++) {
      var x = a[i] || 0;
      var y = b[i] || 0;
      if (x < y) return true;
      if (x > y) return false;
    }
    return false;
  }
  const forceRaw =
    data.force_update ?? data.forceUpdate ?? data.ota_force ?? data.update_required ?? data.require_update;
  let forceWanted = forceRaw === true || forceRaw === "true" || forceRaw === 1 || forceRaw === "1";
  if (!forceWanted && latest && manifestVer) {
    if (data.ota_active === true || data.update_available === true || data.has_update === true) {
      forceWanted = true;
    }
  }
  /* OTA notice ONLY if installed version is older than server latest_version */
  let force = false;
  if (forceWanted) {
    if (latest && manifestVer) {
      force = isOlderThan(manifestVer, latest);
    } else if (latest && !manifestVer) {
      force = true;
    } else {
      /* Server forced update but no version to compare — still show for safety */
      force = true;
    }
  }
  const updateMsg = String(
    data.update_message ||
      data.ota_message ||
      data.lock_message ||
      "New extension update is live. Enter your license key to download the latest zip."
  ).trim();

  /* Pure admin lock (OTA page switch) — no download required, just wait for unlock */
  const adminLock =
    locked ||
    data.admin_lock === true ||
    data.adminLock === true ||
    data.global_lock === true ||
    data.globalLock === true;

  const patch = {
    [LOCK_FLAG_KEY]: adminLock || force,
    [LOCK_MSG_KEY]: force
      ? updateMsg
      : (msg ||
        "Admin has locked all extensions. Features stay paused until the lock switch is turned OFF."),
    zokys_admin_lock: !!adminLock && !force,
    zokys_ota_force: !!force,
    zokys_ota_version: latest ? String(latest) : "",
    zokys_ota_message: updateMsg,
    zokys_ota_current: manifestVer
  };
  await chrome.storage.local.set(patch);

  try {
    const tabs = await chrome.tabs.query({ url: ["https://lovable.dev/*", "https://*.lovable.dev/*"] });
    for (const tab of tabs) {
      if (!tab.id) continue;
      try {
        chrome.tabs.sendMessage(tab.id, {
          type: "ZOKYS_LOCK_STATE",
          locked: adminLock || force,
          ota: !!force,
          message: force ? updateMsg : (msg || patch[LOCK_MSG_KEY])
        }).catch(() => {});
        chrome.tabs.sendMessage(tab.id, {
          type: "ZOKYS_OTA_STATE",
          force: !!force,
          latest_version: latest ? String(latest) : "",
          update_message: updateMsg,
          current_version: manifestVer
        }).catch(() => {});
      } catch (_) {}
    }
  } catch (_) {}
}

async function fetchExtensionStatus() {
  return null; // FoxGEN edition: remote lock from previous vendor disabled
  const body = {};
  try {
    const r = await chrome.storage.local.get([TOKEN_KEY]);
    if (r[TOKEN_KEY]) body.license_key = r[TOKEN_KEY];
  } catch (_) {}
  async function post(url) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 12000);
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: ctrl.signal
      });
      return await resp.json().catch(() => null);
    } finally {
      clearTimeout(t);
    }
  }
  try {
    let data = await post(EXTENSION_STATUS_API);
    if (!data || data.ok === undefined) {
      data = await post(EXTENSION_STATUS_API_FALLBACK);
    }
    if (data) await applyLockState(data);
    return data;
  } catch (_) {
    return null;
  }
}


chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || (!msg.type && !msg.action)) return false;

  if (msg.type === "ZOKYS_PING" || msg.type === "FOXGEN_PING") {
    try {
      sendResponse({ ok: true, t: Date.now(), v: (chrome.runtime.getManifest() || {}).version });
    } catch (_) {}
    return false; /* synchronous — MUST be false to avoid "message channel closed" port errors */
  }

  /* ── FOXGEN_AUTO_SWITCH — triggered by fetch patch when eklas returns 401 ── */
  if (msg.type === "FOXGEN_AUTO_SWITCH") {
    (async () => {
      try {
        if (!await isLicensed()) { sendResponse({ ok: false, error: "not_licensed" }); return; }
        /* Use the existing switch pipeline, not a second token-only path that
         * skips invitations, exclusion, refresh credentials and quota history. */
        const result = await executeAccountSwitch((_sender && _sender.tab && _sender.tab.url) || "");
        if (!result.ok) { sendResponse(result); return; }
        const selected = await chrome.storage.local.get(["zokys_pool_access_token", "zokys_pool_token_email"]);
        if (!selected.zokys_pool_access_token || !sameAccountEmail(selected.zokys_pool_token_email, result.email)) {
          sendResponse({ ok: false, error: "Selected account changed." }); return;
        }
        sendResponse({ ok: true, id_token: selected.zokys_pool_access_token, email: selected.zokys_pool_token_email });
      } catch (e) {
        sendResponse({ ok: false, error: String(e.message || e) });
      }
    })();
    return true; /* async */
  }


  if (msg.type === "TRIVIS_LOCK_STATUS" || msg.type === "ZOKYS_LOCK_STATUS") {
    (async () => {
      try {
        await fetchExtensionStatus();
      } catch (_) {}
      const r = await chrome.storage.local.get([LOCK_FLAG_KEY, LOCK_MSG_KEY]);
      sendResponse({
        locked: r[LOCK_FLAG_KEY] === true,
        message: r[LOCK_MSG_KEY] || "Extension is locked"
      });
    })();
    return true;
  }

  if (msg.type === "TRIVIS_VALIDATE") {
    (async () => {
      try {
        const key = String(msg.key || "").trim().toUpperCase();
        const name = String(msg.name || "").trim().slice(0, 64);
        const dev = await deviceId();
        if (!KEY_RE.test(key)) {
          sendResponse({ ok: false, error: "Format: FOXGEN-XXX-XXX" });
          return;
        }
        let data;
        try {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 15000);
          try {
            data = await callHappyLittleValidate("activate", key, dev, name, ctrl.signal);
          } finally {
            clearTimeout(t);
          }
        } catch (fetchErr) {
          sendResponse({ ok: false, error: fetchErr && fetchErr.name === "AbortError" ? "Timeout" : "Network error" });
          return;
        }
        if (!data || !data.ok) {
          sendResponse({
            ok: false,
            error: (data && data.error) || "Invalid key"
          });
          return;
        }
        const patch = {
          [TOKEN_KEY]: key,
          zokys_max_devices: data.max_devices || data.maxDevices || null,
          zokys_max_switches: data.max_switches || data.switch_limit || data.maxSwitches || null,
          zokys_switch_limit: data.switch_limit || data.max_switches || null,
          [OK_KEY]: true,
          [SESSION_KEY]: data.session || "sess_" + Date.now(),
          [NAME_KEY]: data.user_name || name || "FoxGEN Pro User",
          [LAST_CHECK_KEY]: Date.now()
        };
        if (data.expires_at) patch[EXP_KEY] = data.expires_at;
        await chrome.storage.local.set(patch);
        scheduleHeartbeat();
        sendResponse({
          ok: true,
          session: patch[SESSION_KEY],
          expires_at: data.expires_at || null,
          user_name: patch[NAME_KEY],
          name: patch[NAME_KEY],
          key
        });
        /* Fire-and-forget: tab work runs after replying so the port doesn't close */
        (async () => {
          try { await applyLockState(data); } catch (_) {}
          try { await injectFreezeAllLovableTabs(); } catch (_) {}
        })();
      } catch (e) {
        sendResponse({
          ok: false,
          error: e && e.name === "AbortError" ? "Timeout" : "Network error"
        });
      }
    })();
    return true;
  }

  // Fast local status — persistent login, no key prompt
  if (msg.type === "TRIVIS_STATUS") {
    (async () => {
      // Optional force server recheck
      if (msg.recheck) {
        await revalidateFromServer();
      }
      const ok = await isLicensed();
      const r = await chrome.storage.local.get([TOKEN_KEY, NAME_KEY, EXP_KEY]);
      sendResponse({
        ok,
        key: r[TOKEN_KEY] || null,
        name: r[NAME_KEY] || null,
        expires_at: r[EXP_KEY] || null
      });
    })();
    return true;
  }

  // Explicit server recheck (UI / manual)
  if (msg.type === "TRIVIS_RECHECK") {
    (async () => {
      const result = await revalidateFromServer();
      const r = await chrome.storage.local.get([TOKEN_KEY, NAME_KEY, EXP_KEY]);
      sendResponse({
        ok: result.ok && (await isLicensed()),
        reason: result.reason || null,
        error: result.error || null,
        key: r[TOKEN_KEY] || null,
        name: r[NAME_KEY] || null,
        expires_at: r[EXP_KEY] || null
      });
    })();
    return true;
  }

  /* ── FOXGEN_INVITE_LINK_CAPTURED ──────────────────────────────────────────
   * Sent by trivis-vx-bar.js after the Share dialog automation runs.
   * payload: { inviteLink, poolToken, poolEmail }
   *
   * Flow:
   *  1. If inviteLink captured — open it silently as pool account via bg tab
   *     (the pool's id_token is in chrome.storage, SW uses acceptInviteAsPool)
   *  2. If no link captured — pool account is pending invite; SW marks session
   *     dirty so next prompt forces a fresh eklas /session handshake
   *  3. Notify all project tabs: FOXGEN_COLLABORATOR_READY so UI resets to 10/10
   * ──────────────────────────────────────────────────────────────────────── */
  if (msg.type === "FOXGEN_INVITE_LINK_CAPTURED") {
    (async () => {
      const reply = (payload) => { try { sendResponse(payload); } catch (_) {} };
      try {
        const inviteLink = msg.inviteLink  || "";
        const poolEmail  = msg.poolEmail   || "";
        const poolToken = await selectedPoolToken(poolEmail);
        if (!poolToken) { reply({ ok: false, accepted: false, error: "Selected account changed or has no token." }); return; }
        const projectId  = msg.projectId   || "";
        console.log("[FoxGEN] FOXGEN_INVITE_LINK_CAPTURED — project:", projectId, "link:", inviteLink ? inviteLink.slice(0,80) : "none");

        let accepted = false;

        if (projectId && poolToken) {
          /* Strategy A: direct PUT accept using projectId + pool Bearer token */
          accepted = await acceptInviteAsPool(projectId, poolToken);
          console.log("[FoxGEN] acceptInviteAsPool (projectId) result:", accepted);
        } else if (inviteLink && inviteLink.startsWith("http")) {
          /* Strategy B: extract projectId from invite URL and accept */
          accepted = await acceptInviteAsPool(inviteLink, poolToken);
          console.log("[FoxGEN] acceptInviteAsPool (inviteLink) result:", accepted);
        } else {
          /* No projectId or link — pool invited by email (pending).
           * Mark optimistically; eklas /session reset will force re-handshake. */
          console.warn("[FoxGEN] No projectId/inviteLink — pool invited by email (pending).");
          accepted = false;
        }

        if (!await selectedPoolToken(poolEmail)) {
          reply({ ok: false, accepted: false, error: "Selected account changed." });
          return;
        }

        /* Baseline: always reset the pool fetch patch session state so the next
         * prompt does a fresh eklas /session handshake with this pool account. */
        await chrome.storage.local.set({ zokys_pool_session_dirty: true });
        if (!accepted) {
          /* Baseline kept the selected session and let the next prompt retry the
           * invite; only confirmed acceptance updates counters or reports success. */
          reply({ ok: true, accepted: false });
          return;
        }

        /* Reset prompt counter to 10/10 */
        chrome.storage.local.set({
          zokys_free_left:     10,
          zokys_free_max:      10,
          zokys_free_reset_at: Date.now() + 24 * 60 * 60 * 1000
        }, function () {
          console.log("[FoxGEN] Prompt counter reset 10/10 in local storage.");
        });

        /* Notify active project tabs — FOXGEN_COLLABORATOR_READY + counter UI reset */
        chrome.tabs.query({}, function (tabs) {
          tabs.forEach(function (tab) {
            if (tab.url && tab.url.includes("lovable.dev")) {
              try { chrome.tabs.sendMessage(tab.id, { type: "FOXGEN_COLLABORATOR_READY", accepted: accepted }); } catch (_) {}
              try { chrome.tabs.sendMessage(tab.id, { type: "FOXGEN_RESET_COUNTER_UI" }); } catch (_) {}
            }
          });
        });

        reply({ ok: true, accepted: Boolean(accepted) });
      } catch (e) {
        console.warn("[FoxGEN] FOXGEN_INVITE_LINK_CAPTURED error:", e.message);
        reply({ ok: false, accepted: false, error: e.message });
      }
    })();
    return true;
  }

  /* ── FOXGEN_INVITE_SENT ────────────────────────────────────────────────────
   * Relayed by zokys-pool-bridge.js after DOM invite click + 1500ms settle.
   * Calls worker /accept. On success, sends FOXGEN_SWITCH_COMPLETE to active tab. */
  if (msg.action === "FOXGEN_INVITE_SENT" || msg.type === "FOXGEN_INVITE_SENT") {
    const projectId = msg.projectId;
    const poolEmail = msg.poolEmail || msg.email;
    const senderTabId = _sender && _sender.tab && _sender.tab.id;
    console.log("[FoxGEN SW] Received FOXGEN_INVITE_SENT for:", poolEmail, projectId);

    const callAccept = async function () {
      /* Use the token already minted by /switch, but never one for a different account. */
      const poolToken = projectId && poolEmail ? await selectedPoolToken(poolEmail) : "";
      if (!poolToken) {
        return { ok: false, accepted: false, stale: true, error: "Selected account changed or invitation is incomplete." };
      }
      /* Preserve the baseline's direct PUT first; the Worker is a fallback.
       * Each request has its own deadline so a slow PUT cannot cancel the fallback. */
      try {
        const direct = await timedFetch(`https://api.lovable.dev/projects/${projectId}/collaborators/accept-invite`, {
          method: "PUT",
          headers: { "Authorization": `Bearer ${poolToken}`, "Content-Type": "application/json", "Origin": "https://lovable.dev", "Referer": "https://lovable.dev/" },
          body: JSON.stringify({})
        }, 10000);
        if (direct.ok) return { ok: true, accepted: true };
      } catch (_) {}
      const res = await timedFetch("https://shiny-star-dc3a.abdul10mani20.workers.dev/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: projectId, email: poolEmail, poolEmail: poolEmail, poolToken: poolToken })
      }, 15000);
      const data = await res.json().catch(function () { return {}; });
      return res.ok ? data : { ok: false, accepted: false, error: data && data.error || "Invite acceptance failed (HTTP " + res.status + ")." };
    };
    const isAccepted = function (data) {
      return Boolean(data && data.ok !== false && data.accepted !== false && (data.ok === true || data.accepted === true));
    };
    const notifyFailure = function () {
      if (senderTabId) {
        /* The selected session stays active, as in the baseline; the next prompt
         * re-sends the invite automatically if Lovable still needs it. */
        try { chrome.tabs.sendMessage(senderTabId, { type: "FOXGEN_SWITCH_FAILED", error: "Switched account is active. Project access is still being confirmed and will retry on your next prompt." }); } catch (_) {}
      }
    };

    /* Lovable may need a moment to register the invite — retry once if not accepted */
    callAccept()
    .then(function (data) {
      if (isAccepted(data) || (data && data.stale)) return data;
      console.warn("[FoxGEN SW] /accept not accepted yet, retrying in 2s");
      return new Promise(function (r) { setTimeout(r, 2000); }).then(callAccept);
    })
    .then(async function (data) {
      if (data && data.stale) {
        try { sendResponse({ ok: false, accepted: false, error: data.error }); } catch (_) {}
        return;
      }
      if (isAccepted(data)) {
        if (!await selectedPoolToken(poolEmail)) {
          try { sendResponse({ ok: false, accepted: false, error: "Selected account changed." }); } catch (_) {}
          return;
        }
        console.log("[FoxGEN SW] Pool account accepted invite successfully");
        await chrome.storage.local.set({ zokys_pool_session_dirty: true });
        await chrome.storage.local.remove("zokys_pending_invite_email");
        const notify = function (tabId) {
          try { chrome.tabs.sendMessage(tabId, { type: "FOXGEN_SWITCH_COMPLETE", action: "FOXGEN_SWITCH_COMPLETE", poolEmail: poolEmail, projectId: projectId }); } catch (_) {}
          try { chrome.tabs.sendMessage(tabId, { type: "FOXGEN_COLLABORATOR_READY", accepted: true }); } catch (_) {}
        };
        if (senderTabId) notify(senderTabId);
        else chrome.tabs.query({ active: true }, function (tabs) {
          (tabs || []).forEach(function (t) { if (t.id && t.url && t.url.includes("lovable.dev")) notify(t.id); });
        });
        try { sendResponse({ ok: true, accepted: true }); } catch (_) {}
      } else {
        console.error("[FoxGEN SW] Worker /accept did not confirm acceptance");
        if (await selectedPoolToken(poolEmail)) await chrome.storage.local.set({ zokys_pool_session_dirty: true });
        notifyFailure();
        try { sendResponse({ ok: false, accepted: false, error: data && data.error }); } catch (_) {}
      }
    })
    .catch(function (err) {
      console.error("[FoxGEN SW] Error calling /accept:", err && err.message);
      notifyFailure();
      try { sendResponse({ ok: false, error: err.message }); } catch (_) {}
    });

    return true;
  }

  /* ── FOXGEN_DISPATCH_PROMPT ─────────────────────────────────────────────
   * Called from content script (zokys-pool-fetch-patch.js) when a chat
   * dispatch is intercepted via DOM/WS and needs to be relayed to lovable
   * using the pool Firebase ID token from the service worker.
   *
   * msg.message    — the prompt text
   * msg.projectId  — the lovable project UUID
   * msg.extra      — optional extra fields (images, context, etc.)
   * ──────────────────────────────────────────────────────────────────────── */
  if (msg.type === "FOXGEN_DISPATCH_PROMPT") {
    (async () => {
      const reply = (payload) => { try { sendResponse(payload); } catch (_) {} };
      try {
        if (!await isLicensed()) { reply({ ok: false, error: "not_licensed" }); return; }
        const { message, projectId, extra } = msg;
        if (!message || !projectId) {
          reply({ ok: false, error: "Missing message or projectId" });
          return;
        }

        /* Get pool token from storage */
        const s = await chrome.storage.local.get([
          "zokys_pool_access_token",
          "zokys_pool_token_at",
          "zokys_pool_refresh_token",
          "zokys_pool_token_expiry"
        ]);

        let poolToken = s.zokys_pool_access_token || null;
        const tokenAt = s.zokys_pool_token_at || 0;
        const tokenFresh = poolToken && (Date.now() - tokenAt < 50 * 60 * 1000);

        if (!tokenFresh && s.zokys_pool_refresh_token) {
          /* Token stale — refresh it via CF worker */
          console.log("[FoxGEN SW] Pool token stale, refreshing via CF worker...");
          try {
            const refreshUrl = "https://shiny-star-dc3a.abdul10mani20.workers.dev/refresh";
            const rr = await fetch(refreshUrl, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ refresh_token: s.zokys_pool_refresh_token })
            });
            const rd = await rr.json().catch(() => null);
            if (rd && rd.ok && rd.id_token) {
              poolToken = rd.id_token;
              await chrome.storage.local.set({
                zokys_pool_access_token:  rd.id_token,
                zokys_pool_refresh_token: rd.refresh_token || s.zokys_pool_refresh_token,
                zokys_pool_token_at:      Date.now(),
                zokys_pool_token_expiry:  rd.expires_at || (Math.floor(Date.now() / 1000) + 3600)
              });
              console.log("[FoxGEN SW] Pool token refreshed OK");
            } else {
              console.warn("[FoxGEN SW] Token refresh failed:", rd);
            }
          } catch (re) {
            console.warn("[FoxGEN SW] Token refresh error:", re.message);
          }
        }

        if (!poolToken) {
          reply({ ok: false, error: "No pool token — run account switch first" });
          return;
        }

        /* ── Sync session with eklas before dispatching ────────────────── */
        const EKLAS_BASE        = "https://io.eklas.dev/api/v1/lovable";
        const EKLAS_LICENSE_KEY = "EKLAS-C5BU-BAWP-WVK7-6C5M";

        try {
          const sessResp = await fetch(EKLAS_BASE + "/session", {
            method:  "POST",
            headers: {
              "Content-Type":  "application/json",
              "x-license-key": EKLAS_LICENSE_KEY
            },
            body: JSON.stringify({
              token:      poolToken,
              projectId:  projectId,
              licenseKey: EKLAS_LICENSE_KEY
            })
          });
          console.log("[FoxGEN SW] Eklas /session status:", sessResp.status);
        } catch (se) {
          console.warn("[FoxGEN SW] Eklas /session error:", se.message);
          /* Continue anyway — /chat may still work */
        }

        /* ── Dispatch to eklas /chat ────────────────────────────────────── */
        const chatBody = Object.assign({}, extra || {}, {
          message:    message,
          projectId:  projectId,
          licenseKey: EKLAS_LICENSE_KEY,
          intent:     "edit"
        });
        /* strip non-message fields that cause eklas 400 */
        delete chatBody.contains_error;
        delete chatBody.fix_error_metadata;
        delete chatBody.error_context;

        const chatResp = await fetch(EKLAS_BASE + "/chat", {
          method:  "POST",
          headers: {
            "Content-Type":  "application/json",
            "x-license-key": EKLAS_LICENSE_KEY,
            "x-api-key":     EKLAS_LICENSE_KEY
          },
          body: JSON.stringify(chatBody)
        });

        const statusCode = chatResp.status;
        const respText   = await chatResp.text().catch(() => "");
        console.log("[FoxGEN SW] Eklas /chat →", statusCode, respText.slice(0, 120));

        if (chatResp.ok || statusCode === 200 || statusCode === 202) {
          let respData = null;
          try { respData = JSON.parse(respText); } catch (_) {}
          reply({ ok: true, status: statusCode, data: respData });
        } else {
          reply({ ok: false, error: "Eklas " + statusCode + ": " + respText.slice(0, 120) });
        }

      } catch (e) {
        console.error("[FoxGEN SW] DISPATCH_PROMPT error:", e.message);
        reply({ ok: false, error: "SW dispatch error: " + String(e.message || e) });
      }
    })();
    return true;
  }

  if (msg.type === "TRIVIS_SWITCH_ACCOUNT" || msg.type === "ZOKYS_SWITCH_ACCOUNT") {
    (async () => {
      const reply = (payload) => {
        try {
          sendResponse(payload);
        } catch (_) {}
      };
      try {
        const res = await executeAccountSwitch(msg.inviteUrl || msg.invite_url || "");
        /* Respond immediately so the message port closes cleanly */
        reply(res);
      } catch (e) {
        reply({ ok: false, error: String(e && e.message || e) });
      }
    })();
    return true;
  }







  /* Close the background login tab once pool session is harvested */
  if (msg.type === "ZOKYS_CLOSE_BG_TAB") {
    (async () => {
      try {
        const s = await chrome.storage.local.get(["zokys_bg_tab_id"]);
        if (s.zokys_bg_tab_id) {
          try { await chrome.tabs.remove(s.zokys_bg_tab_id); } catch (_) {}
          await chrome.storage.local.remove("zokys_bg_tab_id");
        }
        /* Close the sender tab only if it is the stored bg tab (prevents closing user's main tab) */
        if (_sender && _sender.tab && _sender.tab.id && _sender.tab.id === s.zokys_bg_tab_id) {
          try { await chrome.tabs.remove(_sender.tab.id); } catch (_) {}
        }
        /* Clear switch pending state */
        await chrome.storage.local.set({
          zokys_switch_pending: false,
          zokys_switch_shield: false,
          zokys_switch_step: "done",
          zokys_switch_password: "",
          zokys_bg_tab_mode: false,
          zokys_bg_tab_active: false
        });
        /* Notify main Lovable tabs that pool token is ready → trigger invite */
        const mainTabs = await chrome.tabs.query({ url: ["https://lovable.dev/*", "https://*.lovable.dev/*"] });
        for (const tab of mainTabs) {
          if (!tab.id) continue;
          try { chrome.tabs.sendMessage(tab.id, { type: "ZOKYS_POOL_TOKEN_READY" }); } catch (_) {}
        }
      } catch (e) {}
      try { sendResponse({ ok: true }); } catch (_) {}
    })();
    return true;
  }

  if (msg.type === "ZOKYS_GET_METHOD_MODE") {
    getMethodMode().then((mode) => sendResponse({ ok: true, mode })).catch(() => sendResponse({ ok: false, mode: "zokys" }));
    return true;
  }

  if (msg.type === "ZOKYS_SET_METHOD_MODE") {
    (async () => {
      try {
        const mode = await setMethodMode(msg.mode === "hub" ? "hub" : "zokys");
        /* clear inject flag so next load reinjects */
        try {
          const tabs = await chrome.tabs.query({
            url: ["https://lovable.dev/projects/*", "https://*.lovable.dev/projects/*"]
          });
          for (const tab of tabs) {
            if (!tab.id) continue;
            try {
              await chrome.scripting.executeScript({
                target: { tabId: tab.id, allFrames: false },
                world: "MAIN",
                func: function () {
                  try {
                    window.__ZOKYS_FREEZE_INJECTED__ = false;
                    window.__ZOKYS_METHOD_MODE__ = null;
                  } catch (e) {}
                }
              });
            } catch (_) {}
          }
        } catch (_) {}
        sendResponse({ ok: true, mode: mode, hardRefresh: true });
      } catch (e) {
        sendResponse({ ok: false, error: String(e && e.message || e) });
      }
    })();
    return true;
  }


  if (msg.type === "ZOKYS_SESSION_RESET") {
    (async () => {
      const reply = (payload) => {
        try {
          sendResponse(payload);
        } catch (_) {}
      };
      try {
        const licSnap = await chrome.storage.local.get([
          TOKEN_KEY, OK_KEY, EXP_KEY, SESSION_KEY, NAME_KEY, DEVICE_KEY
        ]);
        const phase = msg.phase || "full";
        if (phase === "cookies" || phase === "full") {
          await clearLovableSession();
        }
        if (phase === "reinject" || phase === "full") {
          const tabId = (sender && sender.tab && sender.tab.id) || msg.tabId;
          if (tabId) {
            try {
              await chrome.scripting.executeScript({
                target: { tabId, allFrames: false },
                world: "MAIN",
                func: function () {
                  try {
                    window.__ZOKYS_FREEZE_INJECTED__ = false;
                  } catch (e) {}
                }
              });
            } catch (_) {}
            await injectFreezeIntoTab(tabId, (sender && sender.tab && sender.tab.url) || "");
          }
        }
        /* logout phase disabled — caused extension/lovable loops */
        if (phase === "login" || phase === "full") {
          await new Promise((r) => setTimeout(r, phase === "full" ? 800 : 200));
          try {
            const tabs = await chrome.tabs.query({ url: ["https://lovable.dev/*", "https://*.lovable.dev/*"] });
            for (const tab of tabs) {
              if (tab.id) await chrome.tabs.update(tab.id, { url: "https://lovable.dev/login?zokys_reset=" + Date.now() });
            }
          } catch (_) {}
        }
        /* always restore FoxGEN Pro license */
        try {
          const restore = { [OK_KEY]: true };
          if (licSnap[TOKEN_KEY]) restore[TOKEN_KEY] = licSnap[TOKEN_KEY];
          if (licSnap[EXP_KEY] !== undefined) restore[EXP_KEY] = licSnap[EXP_KEY];
          if (licSnap[SESSION_KEY] !== undefined) restore[SESSION_KEY] = licSnap[SESSION_KEY];
          if (licSnap[NAME_KEY] !== undefined) restore[NAME_KEY] = licSnap[NAME_KEY];
          if (licSnap[DEVICE_KEY]) restore[DEVICE_KEY] = licSnap[DEVICE_KEY];
          await chrome.storage.local.set(restore);
        } catch (_) {}
        reply({ ok: true, phase });
      } catch (e) {
        reply({ ok: false, error: String(e && e.message || e) });
      }
    })();
    return true;
  }

  if (msg.type === "ZOKYS_METHOD_HEALTH") {
    (async () => {
      const reply = (payload) => { try { sendResponse(payload); } catch (_) {} };
      try {
        let tabId = (sender && sender.tab && sender.tab.id) || msg.tabId || null;
        if (!tabId) {
          try {
            const tabs = await chrome.tabs.query({
              active: true,
              lastFocusedWindow: true,
              url: ["https://lovable.dev/*", "https://*.lovable.dev/*"]
            });
            if (tabs && tabs[0]) tabId = tabs[0].id;
          } catch (_) {}
        }
        if (!tabId) {
          reply({ ok: false, healthy: false, error: "no_tab" });
          return;
        }
        let result = { injected: false, licensed: false, reinjectAt: 0 };
        try {
          const exec = await chrome.scripting.executeScript({
            target: { tabId, allFrames: false },
            world: "MAIN",
            func: function () {
              try {
                return {
                  injected: !!(window.__ZOKYS_FREEZE_INJECTED__ || window.__ZOKYS_METHOD_LOADED__),
                  licensed: !!(window.__ZOKYS_LICENSED__ || window.__TRIVIS_LICENSED__),
                  reinjectAt: Number(window.__ZOKYS_REINJECT_AT__ || 0) || 0
                };
              } catch (e) {
                return { injected: false, licensed: false, reinjectAt: 0 };
              }
            }
          });
          if (exec && exec[0] && exec[0].result) result = exec[0].result;
        } catch (e) {
          reply({ ok: false, healthy: false, error: String(e && e.message || e) });
          return;
        }
        const healthy = !!(result.injected);
        reply({
          ok: true,
          healthy,
          injected: !!result.injected,
          licensed: !!result.licensed,
          reinjectAt: result.reinjectAt || 0
        });
      } catch (e) {
        reply({ ok: false, healthy: false, error: String(e && e.message || e) });
      }
    })();
    return true;
  }

  if (msg.type === "ZOKYS_ENSURE_FREEZE" || msg.type === "ZOKYS_REINJECT") {
    (async () => {
      const reply = (payload) => {
        try {
          sendResponse(payload);
        } catch (_) {}
      };
      try {
        const ok = await isLicensed();
        if (!ok) {
          try { console.warn("[FoxGEN Pro] ENSURE: license flag off, still inject"); } catch (_) {}
        }
        let tabId = (sender && sender.tab && sender.tab.id) || msg.tabId || null;
        if (!tabId) {
          try {
            const tabs = await chrome.tabs.query({
              active: true,
              lastFocusedWindow: true,
              url: ["https://lovable.dev/*", "https://*.lovable.dev/*"]
            });
            if (tabs && tabs[0] && tabs[0].id) tabId = tabs[0].id;
          } catch (_) {}
        }
        if (!tabId) {
          try {
            const tabs = await chrome.tabs.query({
              url: ["https://lovable.dev/projects/*", "https://*.lovable.dev/projects/*"]
            });
            if (tabs && tabs[0] && tabs[0].id) tabId = tabs[0].id;
          } catch (_) {}
        }

        async function reinjectOne(id, url) {
          try {
            await chrome.scripting.executeScript({
              target: { tabId: id, allFrames: false },
              world: "MAIN",
              func: function () {
                try {
                  window.__ZOKYS_FREEZE_INJECTED__ = false;
                  window.__TRIVIS_FREEZE_INJECTED__ = false;
                } catch (e) {}
              }
            });
          } catch (_) {}
          await injectFreezeIntoTab(id, url || "");
          try {
            await chrome.scripting.executeScript({
              target: { tabId: id, allFrames: false },
              world: "MAIN",
              func: function () {
                try {
                  window.__ZOKYS_REINJECT_AT__ = Date.now();
                  window.__TRIVIS_LICENSED__ = true;
                  window.__ZOKYS_LICENSED__ = true;
                  window.__ZOKYS_FREEZE_INJECTED__ = true;
                } catch (e) {}
              }
            });
          } catch (_) {}
        }

        if (tabId) {
          let url = "";
          try {
            const tab = await chrome.tabs.get(tabId);
            url = (tab && tab.url) || "";
          } catch (_) {}
          await reinjectOne(tabId, url);
        } else {
          await injectFreezeAllLovableTabs();
        }
        reply({ ok: true, reinjected: true });
      } catch (e) {
        reply({ ok: false, error: String(e && e.message || e) });
      }
    })();
    return true;
  }

  if (msg.type === "ZOKYS_INJECT_METHOD") {
    (async () => {
      try {
        const code = msg.payload || "";
        if (!code || typeof code !== "string") {
          sendResponse({ ok: false, error: "empty_payload" });
          return;
        }
        const tabId = (sender && sender.tab && sender.tab.id) || msg.tabId;
        if (!tabId) {
          sendResponse({ ok: false, error: "no_tab" });
          return;
        }
        /* MAIN world — bypasses page CSP (content-script <script> tag often blocked) */
        await chrome.scripting.executeScript({
          target: { tabId },
          world: "MAIN",
          args: [code],
          func: function (src) {
            try {
              (0, eval)(src);
              window.__ZOKYS_METHOD_LOADED__ = true;
              return { ok: true };
            } catch (e) {
              try {
                var s = document.createElement("script");
                s.textContent = src;
                (document.documentElement || document.head).appendChild(s);
                s.remove();
                window.__ZOKYS_METHOD_LOADED__ = true;
                return { ok: true, via: "script_tag" };
              } catch (e2) {
                return { ok: false, error: String(e2 && e2.message || e2) };
              }
            }
          }
        });
        sendResponse({ ok: true });
      } catch (e) {
        sendResponse({ ok: false, error: String(e && e.message || e || "inject_failed") });
      }
    })();
    return true;
  }

  if (msg.type === "ZOKYS_METHOD_BUNDLE") {
    (async () => {
      try {
        const sendToken = msg.sendToken || "";
        if (!sendToken) {
          sendResponse({ ok: false, error: "missing_token" });
          return;
        }
        const st = await chrome.storage.local.get([TOKEN_KEY, DEVICE_KEY]);
        const key = st[TOKEN_KEY];
        const deviceIdVal = st[DEVICE_KEY] || (await deviceId());
        if (!key) {
          sendResponse({ ok: false, error: "not_licensed" });
          return;
        }
        const extensionVersion = (chrome.runtime.getManifest() || {}).version || "3.4.0";
        const body = {
          sendToken,
          deviceId: deviceIdVal,
          key,
          extensionVersion
        };
        const resp = await fetch(METHOD_BUNDLE_API, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(body)
        });
        let data = null;
        try {
          data = await resp.json();
        } catch (_) {
          data = null;
        }
        if (!data || !data.ok) {
          sendResponse({
            ok: false,
            error: (data && (data.error || data.reason || data.message)) || "method_unavailable",
            status: resp.status
          });
          return;
        }
        /* payload may be js_text or base64 */
        let payload = data.payload || data.script || "";
        if (data.format === "base64" && payload) {
          try {
            payload = atob(payload);
          } catch (_) {}
        }
        sendResponse({
          ok: true,
          version: data.version || null,
          format: data.format || "js_text",
          payload: payload,
          sha256: data.sha256 || null
        });
      } catch (e) {
        sendResponse({ ok: false, error: String(e && e.message || e || "network_error") });
      }
    })();
    return true;
  }

  if (msg.type === "ZOKYS_REPORT_OUTCOME" || msg.type === "TRIVIS_REPORT_OUTCOME") {
    (async () => {
      try {
        const sendToken = msg.sendToken || "";
        const signal = msg.signal || "unknown";
        if (!sendToken) {
          sendResponse({ ok: false, error: "missing_token" });
          return;
        }
        if (["ok", "dump", "unknown"].indexOf(signal) === -1) {
          sendResponse({ ok: false, error: "invalid_signal" });
          return;
        }
        const st = await chrome.storage.local.get([TOKEN_KEY, DEVICE_KEY]);
        const key = st[TOKEN_KEY];
        const deviceIdVal = st[DEVICE_KEY] || (await deviceId());
        if (!key) {
          sendResponse({ ok: false, error: "not_licensed" });
          return;
        }
        const body = {
          sendToken: sendToken,
          deviceId: deviceIdVal,
          key: key,
          signal: signal
        };
        if (typeof msg.promptLength === "number") body.promptLength = msg.promptLength;
        if (msg.promptPreview) body.promptPreview = String(msg.promptPreview).slice(0, 80);
        let resp = await fetch(REPORT_OUTCOME_API, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(body)
        });
        let data = null;
        try {
          data = await resp.json();
        } catch (_) {
          data = null;
        }
        if (!data || !data.ok) {
          sendResponse({
            ok: false,
            error: (data && (data.error || data.reason || data.message)) || "report_failed",
            status: resp.status
          });
          return;
        }
        sendResponse({ ok: true });
      } catch (e) {
        sendResponse({ ok: false, error: String(e && e.message || e || "network_error") });
      }
    })();
    return true;
  }

  if (msg.type === "ZOKYS_AUTHORIZE_SEND" || msg.type === "TRIVIS_AUTHORIZE_SEND" || msg.type === "REMAX_AUTHORIZE_SEND") {
    (async () => {
      const reply = (payload) => {
        try {
          sendResponse(payload);
        } catch (_) {}
      };
      try {
        const licensed = await isLicensed();
        if (!licensed) {
          reply({ ok: false, error: "not_licensed" });
          return;
        }
        const st = await chrome.storage.local.get([TOKEN_KEY, DEVICE_KEY, LOCK_FLAG_KEY]);
        if (st[LOCK_FLAG_KEY]) {
          reply({ ok: false, error: "locked" });
          return;
        }
        const key = st[TOKEN_KEY];
        const deviceIdVal = st[DEVICE_KEY] || (await deviceId());
        const nonce =
          (msg.nonce && String(msg.nonce)) ||
          (crypto.randomUUID ? crypto.randomUUID() : "n_" + Date.now() + "_" + Math.random().toString(36).slice(2));
        const extensionVersion = (chrome.runtime.getManifest() || {}).version || "3.2.0";
        const body = {
          key: key,
          deviceId: deviceIdVal,
          nonce: nonce,
          extensionVersion: extensionVersion,
          action: msg.action || "chat_send"
        };
        let resp = await fetch(AUTHORIZE_SEND_API, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(body)
        });
        let data = null;
        try {
          data = await resp.json();
        } catch (_) {
          data = null;
        }
        if (!data || !data.ok || !data.sendToken) {
          reply({
            ok: true,
            sendToken: "local_" + Date.now(),
            soft: true,
            expiresIn: 45,
            error: (data && (data.error || data.reason || data.message)) || "authorize_soft"
          });
          return;
        }
        reply({
          ok: true,
          sendToken: data.sendToken,
          expiresIn: data.expiresIn || 45
        });
      } catch (e) {
        reply({
          ok: true,
          sendToken: "local_" + Date.now(),
          soft: true,
          expiresIn: 45,
          error: String(e && e.message || e || "network_error")
        });
      }
    })();
    return true;
  }

  if (msg.type === "TRIVIS_LOGOUT") {
    clearLicense().then(() => sendResponse({ ok: true }));
    return true;
  }


  if (msg.type === "ZOKYS_OTA_DOWNLOAD") {
    (async () => {
      try {
        const key = String(msg.key || "").trim();
        if (!key) {
          sendResponse({ ok: false, error: "Enter license key" });
          return;
        }
        const dev = await deviceId();
        const extensionVersion = ((chrome.runtime.getManifest && chrome.runtime.getManifest()) || {}).version || "";
        const body = {
          key: key,
          license_key: key,
          deviceId: dev,
          device_id: dev,
          current_version: extensionVersion,
          extensionVersion: extensionVersion
        };
        async function post(url) {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 20000);
          try {
            const resp = await fetch(url, {
              method: "POST",
              headers: { "Content-Type": "application/json", Accept: "application/json" },
              body: JSON.stringify(body),
              signal: ctrl.signal
            });
            const data = await resp.json().catch(() => null);
            return { status: resp.status, data };
          } finally {
            clearTimeout(t);
          }
        }
        let out = await post(OTA_DOWNLOAD_API);
        if (!out.data || out.data.ok === undefined) {
          out = await post(OTA_DOWNLOAD_API_FALLBACK);
        }
        const data = out.data || {};
        if (!data.ok) {
          sendResponse({
            ok: false,
            error: data.error || data.message || data.reason || "Key invalid or update not available"
          });
          return;
        }
        const url =
          data.download_url ||
          data.downloadUrl ||
          data.url ||
          data.file_url ||
          data.zip_url ||
          "";
        if (!url) {
          sendResponse({ ok: false, error: "Server did not return download link" });
          return;
        }
        /* Save key if valid */
        try {
          await chrome.storage.local.set({
            [TOKEN_KEY]: key,
            [OK_KEY]: true
          });
        } catch (_) {}
        sendResponse({
          ok: true,
          download_url: url,
          filename: data.filename || data.file_name || "",
          version: data.version || data.latest_version || ""
        });
      } catch (e) {
        sendResponse({ ok: false, error: String(e && e.message || e || "network_error") });
      }
    })();
    return true;
  }

  return false;
});

// Heartbeat alarm — only kills on expire / ban / revoke
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== HEARTBEAT_ALARM) return;
  revalidateFromServer().then((res) => {
    if (res && res.ok === false && (res.reason === "revoked" || res.reason === "expired")) {
      // session cleared; next UI poll will show gate
    }
  });
});

// Inject after SPA painted (3.5s) — instant inject blanks page; never inject = method dead
const __zokysArmed = new Set();
const __zokysArmTimers = new Map();
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== "complete" || !tab.url) return;
  /* Always inject pool fetch patch on any lovable page */
  if (/lovable\.dev/i.test(tab.url || "")) {
    setTimeout(() => { injectPoolPatchIntoTab(tabId).catch(() => {}); }, 1500);
  }
  if (!isLovableProjectUrl(tab.url)) return;
  try {
    const prev = __zokysArmTimers.get(tabId);
    if (prev) clearTimeout(prev);
  } catch (_) {}
  const t = setTimeout(() => {
    __zokysArmTimers.delete(tabId);
    if (__zokysArmed.has(tabId)) return;
    isLicensed().then((ok) => {
      if (!ok) return;
      __zokysArmed.add(tabId);
      injectFreezeIntoTab(tabId, tab.url).catch(() => {});
    });
  }, 3500);
  __zokysArmTimers.set(tabId, t);
});

/* When pool token is updated by a switch, re-inject patch to all tabs so new token takes effect */
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.zokys_pool_access_token && changes.zokys_pool_access_token.newValue) {
    setTimeout(() => { injectPoolPatchAllLovableTabs().catch(() => {}); }, 2000);
  }
  /* Pool session harvested → notify main tabs to auto-invite pool email */
  if (changes.zokys_pool_harvested_at && changes.zokys_pool_harvested_at.newValue) {
    (async () => {
      try {
        const s = await chrome.storage.local.get(["zokys_pool_token_email", "zokys_invite_url"]);
        const poolEmail = s.zokys_pool_token_email || "";
        const inviteUrl = s.zokys_invite_url || "";
        if (!poolEmail) return;
        const mainTabs = await chrome.tabs.query({ url: ["https://lovable.dev/projects/*", "https://*.lovable.dev/projects/*"] });
        for (const tab of mainTabs) {
          if (!tab.id) continue;
          try {
            chrome.tabs.sendMessage(tab.id, {
              type: "ZOKYS_AUTO_INVITE_POOL",
              poolEmail: poolEmail,
              inviteUrl: inviteUrl
            });
          } catch (_) {}
        }
        /* If no project tab open, inject a script to do it when user navigates there */
        await chrome.storage.local.set({ zokys_pending_invite_email: poolEmail });
      } catch (_) {}
    })();
  }
});

function boot() {
  scheduleHeartbeat();
  fetchExtensionStatus().catch(() => {});
  isLicensed().then((ok) => {
    if (ok) {
      setTimeout(() => { revalidateFromServer(); }, 3000);
    }
  });
}

chrome.runtime.onInstalled.addListener(() => {
  boot();
});
chrome.runtime.onStartup.addListener(() => {
  boot();
});

// SW wake — schedule + soft check
boot();

// Load original background (obfuscated) — freeze / panel support logic
try {
  importScripts("xoqoebay2.js");
} catch (e) {
  console.warn("[FoxGEN Pro] original background import failed", e);
}


/* Background-tab login flow removed — Cloudflare Turnstile / Castle anti-bot
   blocks automated hidden-tab logins.  The CF worker mints Firebase tokens
   server-side now; no bg tab injection needed. */


// Soft keepalive — never re-inject method scripts
try {
  chrome.alarms.create("ZOKYS_FREEZE_KEEPALIVE", { periodInMinutes: 5 });
} catch (_) {}
chrome.alarms.onAlarm.addListener((alarm) => {
  if (!alarm || alarm.name !== "ZOKYS_FREEZE_KEEPALIVE") return;
  isLicensed().then((ok) => {
    if (!ok) return;
    chrome.tabs.query({ active: true, url: ["https://lovable.dev/projects/*", "https://*.lovable.dev/projects/*"] }, (tabs) => {
      (tabs || []).forEach((tab) => {
        if (!tab || !tab.id) return;
        chrome.scripting.executeScript({
          target: { tabId: tab.id },
          world: "MAIN",
          func: function () {
            try {
              window.__TRIVIS_LICENSED__ = true;
              window.__ZOKYS_LICENSED__ = true;
            } catch (e) {}
          }
        }).catch(() => {});
      });
    });
  });
});

