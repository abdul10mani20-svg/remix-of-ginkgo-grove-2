/* Additive browser-auth backup. No pool service, relay, or worker changes. */
(function () {
  "use strict";
  const BACKUP = "zokys_main_auth_backup";
  const POOL_KEYS = ["zokys_pool_access_token", "zokys_pool_refresh_token", "zokys_pool_token_expiry", "zokys_pool_token_email", "zokys_pool_token_at", "zokys_pool_harvested_at", "zokys_pool_owner_uid", "zokys_pool_session_dirty", "zokys_pending_invite_email", "zokys_switch_email", "zokys_last_pool_email", "zokys_switch_at", "zokys_invite_url"];
  function trusted(url) {
    try { const u = new URL(url); return u.protocol === "https:" && /^(?:[a-z0-9-]+\.)*lovable\.dev$/i.test(u.hostname); } catch (_) { return false; }
  }
  /* Serialized by Chrome into the page; intentionally self-contained. */
  async function browserAuth(action, saved) {
    if (action === "restore") window.__LX_RESTORING_MAIN__ = true;
    let restoredOk = false;
    const local = {};
    const authKey = /^(sb-.+-auth-token|supabase\.auth\.token)$/;
    const db = await new Promise((resolve) => {
      let settled = false;
      const finish = value => {
        if (settled) { if (value) value.close(); return; }
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => finish(null), 3000);
      const req = indexedDB.open("firebaseLocalStorageDb");
      req.onupgradeneeded = () => { req.transaction.abort(); };
      req.onblocked = () => finish(null);
      req.onerror = () => finish(null);
      req.onsuccess = () => finish(req.result);
    }).catch(() => null);
    try {
      if (action === "capture") {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && authKey.test(key)) local[key] = localStorage.getItem(key);
        }
        const rows = db && db.objectStoreNames.contains("firebaseLocalStorage") ? await new Promise((resolve, reject) => {
          const tx = db.transaction("firebaseLocalStorage", "readonly");
          const req = tx.objectStore("firebaseLocalStorage").getAll();
          req.onsuccess = () => resolve(req.result.filter(r => /^firebase:authUser:/.test(r.fbase_key || "")));
          req.onerror = () => reject(new Error("Unable to read main account"));
        }) : [];
        return { origin: location.origin, local: local, rows: rows };
      }
      if (!saved || saved.origin !== location.origin) return false;
      if (saved.rows.length) {
        if (!db || !db.objectStoreNames.contains("firebaseLocalStorage")) return false;
        await new Promise((resolve, reject) => {
          const tx = db.transaction("firebaseLocalStorage", "readwrite");
          const store = tx.objectStore("firebaseLocalStorage");
          for (const row of saved.rows) store.put(row);
          tx.oncomplete = () => resolve(true);
          tx.onerror = tx.onabort = () => reject(new Error("Unable to restore main account"));
        });
      }
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && authKey.test(key)) localStorage.removeItem(key);
      }
      for (const [key, value] of Object.entries(saved.local)) {
        if (authKey.test(key) && typeof value === "string") localStorage.setItem(key, value);
      }
      restoredOk = true;
      return true;
    } finally {
      if (action === "restore" && !restoredOk) window.__LX_RESTORING_MAIN__ = false;
      if (db) db.close();
    }
  }
  const authCookie = c => /(?:session|auth|token)/i.test(c.name) && /^(?:[a-z0-9-]+\.)*lovable\.dev$/i.test(c.domain.replace(/^\./, ""));
  async function cookies() { return (await chrome.cookies.getAll({ domain: "lovable.dev" })).filter(authCookie); }
  let busy = null;
  async function captureMain() {
    const stored = await chrome.storage.local.get([BACKUP, "zokys_pool_token_email", "zokys_pool_access_token"]);
    /* Preserve the first genuine main session across consecutive pool switches. */
    if (stored[BACKUP] && stored.zokys_pool_access_token) return true;
    const snapshots = {};
    const tabs = await chrome.tabs.query({ url: ["https://lovable.dev/*", "https://*.lovable.dev/*"] });
    for (const tab of tabs) {
      if (!tab.id || !trusted(tab.url)) continue;
      const origin = new URL(tab.url).origin;
      if (snapshots[origin]) continue;
      const result = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: "MAIN", func: browserAuth, args: ["capture", null] });
      const snapshot = result && result[0] && result[0].result;
      if (!snapshot || (!snapshot.rows.length && !Object.keys(snapshot.local).length)) continue;
      const poolEmail = String(stored.zokys_pool_token_email || "").toLowerCase();
      /* An installation already using pool credentials cannot invent a main login. */
      if (stored.zokys_pool_access_token && (!snapshot.rows.length || snapshot.rows.some(r => String(r.value && r.value.email || "").toLowerCase() === poolEmail))) continue;
      snapshots[origin] = snapshot;
    }
    if (!Object.keys(snapshots).length) return false;
    await chrome.storage.local.set({ [BACKUP]: { snapshots: snapshots, cookies: await cookies(), savedAt: Date.now() } });
    return true;
  }
  async function restoreMain() {
    const stored = await chrome.storage.local.get(BACKUP);
    const backup = stored[BACKUP];
    if (!backup || !backup.snapshots) return { ok: false, error: "No main-account backup is available. Sign in to your main account once before switching again." };
    const tabs = (await chrome.tabs.query({ url: ["https://lovable.dev/*", "https://*.lovable.dev/*"] })).filter(t => t.id && trusted(t.url));
    const restored = new Set();
    for (const tab of tabs) {
      const origin = new URL(tab.url).origin;
      const snapshot = backup.snapshots[origin];
      if (!snapshot || restored.has(origin)) continue;
      const result = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: "MAIN", func: browserAuth, args: ["restore", snapshot] });
      if (!result || !result[0] || result[0].result !== true) throw new Error("Main account could not be restored. Your backup has been kept; please try again.");
      restored.add(origin);
    }
    if (!restored.size) return { ok: false, error: "Open the original Lovable page and try again." };
    for (const cookie of await cookies()) {
      await chrome.cookies.remove({ url: "https://" + cookie.domain.replace(/^\./, "") + cookie.path, name: cookie.name, storeId: cookie.storeId });
    }
    for (const cookie of backup.cookies || []) {
      if (!authCookie(cookie)) continue;
      const details = { url: "https://" + cookie.domain.replace(/^\./, "") + cookie.path, name: cookie.name, value: cookie.value, path: cookie.path, secure: cookie.secure, httpOnly: cookie.httpOnly, sameSite: cookie.sameSite, storeId: cookie.storeId };
      if (!cookie.hostOnly) details.domain = cookie.domain;
      if (!cookie.session) {
        if (cookie.expirationDate <= Date.now() / 1000) continue;
        details.expirationDate = cookie.expirationDate;
      }
      if (!await chrome.cookies.set(details)) throw new Error("Unable to restore the main login. Your backup has been kept.");
    }
    await chrome.storage.local.remove(POOL_KEYS);
    await chrome.storage.local.set({ zokys_switch_pending: false, zokys_switch_shield: false, zokys_bg_tab_mode: false, zokys_switch_step: "main", zokys_switch_password: "" });
    /* Keep backup until the next original-session capture; never include it in ZIPs. */
    await chrome.storage.local.remove(BACKUP);
    for (const tab of tabs) if (restored.has(new URL(tab.url).origin)) {
      try { await chrome.tabs.sendMessage(tab.id, { type: "LX_MAIN_ACCOUNT_RESTORED" }); } catch (_) {}
    }
    return { ok: true, reloadTabs: tabs.filter(tab => restored.has(new URL(tab.url).origin)).map(tab => tab.id) };
  }
  function exclusive(task) {
    if (busy) return busy.then(() => exclusive(task));
    busy = task().finally(() => { busy = null; });
    return busy;
  }
  globalThis.LXMainAccount = Object.freeze({ capture: () => exclusive(captureMain).catch(() => false) });
  chrome.runtime.onMessage.addListener(function (message, sender, respond) {
    if (!message || message.type !== "ZOKYS_RESTORE_MAIN_ACCOUNT") return false;
    if (sender.id !== chrome.runtime.id || !sender.tab || !trusted(sender.url || sender.tab.url)) return false;
    exclusive(restoreMain).then(result => {
      if (!result.ok) { respond(result); return; }
      respond({ ok: true });
      /* Reply before navigation closes the sender's message port. */
      setTimeout(() => {
        for (const id of result.reloadTabs) chrome.tabs.reload(id).catch(() => {});
      }, 100);
    }).catch(() => respond({ ok: false, error: "Main account could not be restored. Your backup has been kept; please try again." }));
    return true;
  });
})();
