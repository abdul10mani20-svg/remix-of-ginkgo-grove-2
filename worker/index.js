/**
 * FoxGEN Pool Worker v4 + additive Happy Little quota and durable cooldowns.
 * Original Firebase exchange, response fields, round-robin behavior and exact
 * PUT invite acceptance are preserved. No account credentials live in source.
 */
import {
  QuotaError,
  assertSwitchAvailable,
  consumeSwitch,
  quotaErrorResponse,
  readQuota,
} from "./license-quota.js";

const FIREBASE_API_KEY = "AIzaSyBQNjlw9Vp4tP4VVeANzyPJnqbG2wLbYPw";
const FIREBASE_REFRESH_URL = `https://securetoken.googleapis.com/v1/token?key=${FIREBASE_API_KEY}`;
const FIREBASE_SIGNIN_URL = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FIREBASE_API_KEY}`;
const COOLDOWN_MS = (24 * 60 + 5) * 60 * 1000;
const ACCOUNT_ROUTES = new Set(["/debug", "/keepalive", "/setup", "/add-account", "/refresh", "/switch", "/accept"]);

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Maintenance-Key",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function html(body, status = 200) {
  return new Response(body, { status, headers: { ...CORS, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

function withCors(response) {
  const wrapped = new Response(response.body, response);
  for (const [key, value] of Object.entries(CORS)) wrapped.headers.set(key, value);
  wrapped.headers.set("Cache-Control", "no-store");
  return wrapped;
}

async function bodyJson(request) {
  try { return await request.json(); } catch { return {}; }
}

function emailOf(value) {
  return String(value || "").trim().toLowerCase();
}

function identityOf(body) {
  return {
    license_key: String(body.license_key || body.licenseKey || body.key || "").trim(),
    device_id: String(body.device_id || body.deviceId || "").trim(),
  };
}

function projectIdOf(body) {
  let projectId = String(body.projectId || body.project_id || "").trim();
  const inviteUrl = String(body.invite_url || body.inviteUrl || "").trim();
  if (!projectId && inviteUrl) {
    const match = inviteUrl.match(/projects\/([0-9a-fA-F-]{36})/i);
    if (match) projectId = match[1];
  }
  return projectId;
}

function safeEqual(left, right) {
  const a = String(left || "");
  const b = String(right || "");
  if (!a || a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index++) difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return difference === 0;
}

function maintenanceAllowed(request, env) {
  const configured = typeof env.MAINTENANCE_KEY === "string" && env.MAINTENANCE_KEY.length >= 32;
  if (!configured) return false;
  const authorization = request.headers.get("Authorization") || "";
  const supplied = request.headers.get("X-Maintenance-Key") ||
    (authorization.startsWith("Bearer ") ? authorization.slice(7) : "");
  return safeEqual(supplied, env.MAINTENANCE_KEY);
}

function maintenanceRequired(request, env) {
  if (maintenanceAllowed(request, env)) return null;
  if (typeof env.MAINTENANCE_KEY !== "string" || env.MAINTENANCE_KEY.length < 32) {
    return json({ ok: false, error: "maintenance_not_configured" }, 503);
  }
  return json({ ok: false, error: "maintenance_unauthorized" }, 401);
}

async function firebaseRefresh(refreshToken) {
  const resp = await fetch(FIREBASE_REFRESH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(refreshToken)}`,
  });
  const text = await resp.text().catch(() => "");
  let data;
  try { data = JSON.parse(text); } catch { data = null; }
  if (!resp.ok || !data || !data.id_token) {
    return { ok: false, status: resp.status, error: data?.error?.message || "Firebase token refresh failed" };
  }
  return {
    ok: true,
    id_token: data.id_token,
    refresh_token: data.refresh_token,
    expires_in: parseInt(data.expires_in || "3600", 10),
    user_id: data.user_id,
  };
}

async function firebaseSignIn(email, password) {
  const resp = await fetch(FIREBASE_SIGNIN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const text = await resp.text().catch(() => "");
  let data;
  try { data = JSON.parse(text); } catch { data = null; }
  if (!resp.ok || !data || !data.refreshToken) {
    return { ok: false, status: resp.status, error: data?.error?.message || "Firebase sign-in failed" };
  }
  return {
    ok: true,
    id_token: data.idToken,
    refresh_token: data.refreshToken,
    expires_in: parseInt(data.expiresIn || "3600", 10),
    uid: data.localId,
  };
}

function normalizeAccounts(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const accounts = [];
  for (const record of value) {
    if (!record || typeof record !== "object") return [];
    const email = emailOf(record.email);
    const refreshToken = String(record.refresh_token || "").trim();
    const password = String(record.password || "").trim();
    if (!email || seen.has(email) || (!refreshToken && !password)) return [];
    seen.add(email);
    accounts.push({
      email,
      uid: String(record.uid || "").trim(),
      refresh_token: refreshToken,
      ...(password ? { password } : {}),
    });
  }
  return accounts;
}

// Cloudflare secrets are limited to 5 KB each. Large pools are split into
// numbered JSON-array secrets; every chunk remains server-only credential data.
function configuredAccountRecords(env) {
  const records = [];
  const append = raw => {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error("Account pool chunk must be an array");
    records.push(...parsed);
  };
  if (typeof env.ACCOUNT_POOL_JSON === "string") append(env.ACCOUNT_POOL_JSON);
  for (let index = 1; index <= 100; index++) {
    const raw = env[`ACCOUNT_POOL_JSON_${index}`];
    if (typeof raw !== "string") break;
    append(raw);
  }
  return records;
}

async function acceptLovableInvite(projectId, idToken) {
  try {
    const res = await fetch(`https://api.lovable.dev/projects/${encodeURIComponent(projectId)}/collaborators/accept-invite`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${idToken}`,
        "Content-Type": "application/json",
        Origin: "https://lovable.dev",
        Referer: "https://lovable.dev/",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
      },
      body: JSON.stringify({}),
    });
    const body = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, body };
  } catch {
    return { ok: false, error: "Invite acceptance request failed" };
  }
}

function coordinator(env) {
  if (!env.POOL_COORDINATOR) return null;
  return env.POOL_COORDINATOR.get(env.POOL_COORDINATOR.idFromName("foxgen-pool-v4"));
}

function quotaFailure(error) {
  return withCors(quotaErrorResponse(error));
}

export class PoolCoordinator {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request) {
    const respond = async () => {
      try {
        return await this.route(request);
      } catch (error) {
        return this.errorResponse(error);
      }
    };
    try {
      return await this.ctx.blockConcurrencyWhile(respond);
    } catch (error) {
      return this.errorResponse(error);
    }
  }

  errorResponse(error) {
    if (error instanceof QuotaError) return quotaFailure(error);
    console.error("FoxGEN coordinator request failed", error instanceof Error ? `${error.name}: ${error.message}` : "Unknown error");
    return json({ ok: false, error: "internal_error" }, 500);
  }

  async getAccounts() {
    const stored = await this.ctx.storage.get("accounts");
    let accounts = normalizeAccounts(stored);
    if (accounts.length) return accounts;

    try {
      if (this.env.FOXGEN_KV) {
        const raw = await this.env.FOXGEN_KV.get("pool_accounts");
        if (raw) accounts = normalizeAccounts(JSON.parse(raw));
      }
    } catch { accounts = []; }
    if (!accounts.length) {
      try { accounts = normalizeAccounts(configuredAccountRecords(this.env)); } catch { accounts = []; }
    }
    if (accounts.length) await this.ctx.storage.put("accounts", accounts);
    return accounts;
  }

  async saveAccounts(accounts) {
    const normalized = normalizeAccounts(accounts);
    if (!normalized.length) throw new Error("Invalid account pool");
    await this.ctx.storage.put("accounts", normalized);
    try {
      if (this.env.FOXGEN_KV) await this.env.FOXGEN_KV.put("pool_accounts", JSON.stringify(normalized));
    } catch { /* Durable Object storage remains authoritative. */ }
  }

  async getNextIndex(total) {
    let current = Number(await this.ctx.storage.get("pool_index"));
    if (!Number.isSafeInteger(current) || current < 0) {
      current = 0;
      try {
        if (this.env.FOXGEN_KV) current = parseInt(await this.env.FOXGEN_KV.get("pool_index") || "0", 10) || 0;
      } catch { current = 0; }
    }
    const next = (current + 1) % total;
    await this.ctx.storage.put("pool_index", next);
    try {
      if (this.env.FOXGEN_KV) await this.env.FOXGEN_KV.put("pool_index", String(next));
    } catch { /* Durable Object storage remains authoritative. */ }
    return current % total;
  }

  async cooldowns() {
    const stored = await this.ctx.storage.get("account_cooldowns");
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
    return Object.fromEntries(Object.entries(stored).filter(([, value]) => Number.isFinite(value) && value > 0));
  }

  async updateRefreshToken(email, newRefreshToken) {
    const accounts = await this.getAccounts();
    const index = accounts.findIndex(account => account.email === emailOf(email));
    if (index < 0 || !newRefreshToken) return;
    accounts[index] = { ...accounts[index], refresh_token: newRefreshToken };
    await this.saveAccounts(accounts);
  }

  async keepAliveAllAccounts() {
    const accounts = await this.getAccounts();
    const log = { ts: Date.now(), total: accounts.length, ok: 0, failed: 0, results: [] };
    const updated = [...accounts];
    const configuredDelay = Number(this.env.KEEPALIVE_DELAY_MS ?? 500);
    const delay = Number.isFinite(configuredDelay) ? Math.max(0, Math.min(2000, configuredDelay)) : 500;

    for (let index = 0; index < accounts.length; index++) {
      const account = accounts[index];
      if (!account.refresh_token) {
        log.results.push({ email: account.email, status: "no_token" });
        log.failed++;
        continue;
      }
      try {
        const result = await firebaseRefresh(account.refresh_token);
        if (result.ok) {
          if (result.refresh_token && result.refresh_token !== account.refresh_token) {
            updated[index] = { ...account, refresh_token: result.refresh_token };
          }
          log.results.push({ email: account.email, status: "ok", token_rotated: result.refresh_token !== account.refresh_token });
          log.ok++;
        } else {
          log.results.push({ email: account.email, status: "failed", error: result.error });
          log.failed++;
        }
      } catch {
        log.results.push({ email: account.email, status: "error", error: "Firebase refresh request failed" });
        log.failed++;
      }
      if (delay && index + 1 < accounts.length) await new Promise(resolve => setTimeout(resolve, delay));
    }

    if (updated.length) await this.saveAccounts(updated);
    await this.ctx.storage.put("keepalive_log", log);
    try {
      if (this.env.FOXGEN_KV) await this.env.FOXGEN_KV.put("keepalive_log", JSON.stringify(log));
    } catch { /* Durable Object storage remains authoritative. */ }
    return log;
  }

  async route(request) {
    const url = new URL(request.url);

    if (url.pathname === "/scheduled-keepalive" && request.method === "POST") {
      if (request.headers.get("X-FoxGEN-Scheduled") !== "1") return json({ ok: false, error: "Unknown endpoint" }, 404);
      const log = await this.keepAliveAllAccounts();
      return json({ ok: true, total: log.total, refreshed: log.ok, failed: log.failed });
    }

    if (url.pathname === "/debug") {
      const denied = maintenanceRequired(request, this.env);
      if (denied) return denied;
      const accounts = await this.getAccounts();
      const cooldowns = await this.cooldowns();
      const keepaliveLog = await this.ctx.storage.get("keepalive_log") || null;
      return json({
        ok: true,
        count: accounts.length,
        accounts: accounts.map(account => ({
          email: account.email,
          uid: account.uid || "(missing)",
          has_refresh_token: Boolean(account.refresh_token),
          has_password: Boolean(account.password),
          cooldown_until: Number.isFinite(cooldowns[account.email]) ? new Date(cooldowns[account.email]).toISOString() : null,
        })),
        last_keepalive: keepaliveLog,
      });
    }

    if (url.pathname === "/keepalive") {
      const denied = maintenanceRequired(request, this.env);
      if (denied) return denied;
      const log = await this.keepAliveAllAccounts();
      if ((request.headers.get("Accept") || "").includes("text/html")) {
        const rows = log.results.map(result => `<tr><td style="padding:8px 12px">${result.email}</td><td style="padding:8px 12px">${result.status === "ok" ? "alive" : "failed"}</td></tr>`).join("");
        return html(`<html><body style="font-family:sans-serif;padding:20px"><h2>FoxGEN Keep-Alive Results</h2><p>${log.ok}/${log.total} tokens alive</p><table style="border-collapse:collapse"><tr><th style="padding:8px 12px;text-align:left">Account</th><th style="padding:8px 12px;text-align:left">Status</th></tr>${rows}</table></body></html>`);
      }
      return json({ ok: true, log });
    }

    if (url.pathname === "/setup" && request.method === "GET") {
      const denied = maintenanceRequired(request, this.env);
      if (denied) return denied;
      const email = emailOf(url.searchParams.get("email"));
      const password = String(url.searchParams.get("password") || "").trim();
      if (!email || !password) return json({ ok: false, error: "email and password required" }, 400);
      const signIn = await firebaseSignIn(email, password);
      if (!signIn.ok) return json({ ok: false, error: `Sign-in failed: ${signIn.error}` }, 400);
      const accounts = await this.getAccounts();
      const existing = accounts.findIndex(account => account.email === email);
      const record = { email, uid: signIn.uid || "", refresh_token: signIn.refresh_token, password };
      if (existing >= 0) accounts[existing] = record;
      else accounts.push(record);
      await this.saveAccounts(accounts);
      return json({ ok: true, action: existing >= 0 ? "updated" : "added", email, total_accounts: accounts.length });
    }

    if (url.pathname === "/add-account" && request.method === "POST") {
      const denied = maintenanceRequired(request, this.env);
      if (denied) return denied;
      const body = await bodyJson(request);
      const email = emailOf(body.email);
      const uid = String(body.uid || "").trim();
      let refreshToken = String(body.refresh_token || "").trim();
      const password = String(body.password || "").trim();
      if (!email) return json({ ok: false, error: "email required" }, 400);
      if (!refreshToken && password) {
        const signIn = await firebaseSignIn(email, password);
        if (!signIn.ok) return json({ ok: false, error: `Sign-in failed: ${signIn.error}` }, 400);
        refreshToken = signIn.refresh_token;
      }
      if (!refreshToken) return json({ ok: false, error: "refresh_token or password required" }, 400);
      const verify = await firebaseRefresh(refreshToken);
      if (!verify.ok) return json({ ok: false, error: `Token invalid: ${verify.error}` }, 400);
      const accounts = await this.getAccounts();
      const existing = accounts.findIndex(account => account.email === email);
      const record = { email, uid: uid || verify.user_id || "", refresh_token: verify.refresh_token || refreshToken, ...(password ? { password } : {}) };
      if (existing >= 0) accounts[existing] = record;
      else accounts.push(record);
      await this.saveAccounts(accounts);
      return json({ ok: true, action: existing >= 0 ? "updated" : "added", email, total_accounts: accounts.length });
    }

    if (url.pathname === "/refresh" && request.method === "POST") {
      const body = await bodyJson(request);
      const email = emailOf(body.email);
      const refreshToken = String(body.refresh_token || "").trim();
      if (!refreshToken) {
        const denied = maintenanceRequired(request, this.env);
        if (denied) return denied;
        const accounts = await this.getAccounts();
        const account = accounts.find(item => item.email === email);
        if (!account?.refresh_token) return json({ ok: false, error: "refresh_token or valid email required" }, 400);
        return this.refreshAccountToken(account.refresh_token, email);
      }
      return this.refreshAccountToken(refreshToken, email);
    }

    if (url.pathname === "/switch" && request.method === "POST") return this.switchAccount(request);

    if (url.pathname === "/accept" && request.method === "POST") {
      const body = await bodyJson(request);
      const projectId = projectIdOf(body);
      const email = emailOf(body.email || body.poolEmail);
      let poolToken = String(body.poolToken || body.id_token || "").trim();
      if (!projectId) return json({ ok: false, error: "Missing projectId" }, 400);
      if (!poolToken) {
        const denied = maintenanceRequired(request, this.env);
        if (denied) return denied;
        const accounts = await this.getAccounts();
        const account = accounts.find(item => item.email === email);
        if (!account) return json({ ok: false, error: "Pool account identity mismatch" }, 409);
        if (account.refresh_token) {
          const refreshed = await firebaseRefresh(account.refresh_token);
          if (refreshed.ok) {
            poolToken = refreshed.id_token;
            if (refreshed.refresh_token && refreshed.refresh_token !== account.refresh_token) {
              await this.updateRefreshToken(email, refreshed.refresh_token);
            }
          }
        }
      }
      if (!poolToken) return json({ ok: false, error: "Unable to obtain pool token" }, 500);
      const result = await acceptLovableInvite(projectId, poolToken);
      return json({ ok: result.ok, status: result.status, projectId, email, details: result.body || result.error });
    }

    return json({ ok: false, error: "Unknown endpoint" }, 404);
  }

  async refreshAccountToken(refreshToken, email) {
    const result = await firebaseRefresh(refreshToken);
    if (!result.ok) return json({ ok: false, error: result.error }, 400);
    const accounts = await this.getAccounts();
    const matched = email ? accounts.find(account => account.email === email) : accounts.find(account => account.refresh_token === refreshToken);
    if (matched && result.refresh_token && result.refresh_token !== refreshToken) {
      await this.updateRefreshToken(matched.email, result.refresh_token);
    }
    return json({
      ok: true,
      id_token: result.id_token,
      refresh_token: result.refresh_token,
      expires_in: result.expires_in,
      expires_at: Math.floor(Date.now() / 1000) + result.expires_in,
    });
  }

  async switchAccount(request) {
    const body = await bodyJson(request);
    const quota = await readQuota(identityOf(body));
    assertSwitchAvailable(quota);

    const accounts = await this.getAccounts();
    if (!accounts.length) return json({ ok: false, error: "No pool accounts configured." }, 503);
    const excludeEmail = emailOf(body.exclude_email || body.excludeEmail);
    const eligible = accounts.filter(account => !excludeEmail || account.email !== excludeEmail);
    if (!eligible.length) return json({ ok: false, error: "No non-excluded pool account available." }, 503);

    const now = Date.now();
    const cooldowns = await this.cooldowns();
    const available = eligible.filter(account => !cooldowns[account.email] || cooldowns[account.email] <= now);
    if (!available.length) {
      const next = Math.min(...eligible.map(account => cooldowns[account.email] || now));
      return json({
        ok: false,
        error: "account_cooldown",
        message: "No pool account is outside its 24h 5m cooldown.",
        next_account_available_at: Number.isFinite(next) ? new Date(next).toISOString() : null,
      }, 429);
    }

    const index = await this.getNextIndex(available.length);
    const account = available[index % available.length];
    const email = account.email;
    const uid = account.uid;
    const originalRefreshToken = account.refresh_token;

    let result = null;
    if (originalRefreshToken) result = await firebaseRefresh(originalRefreshToken);
    if ((!result || !result.ok) && account.password) result = await firebaseSignIn(email, account.password);
    if (!result || !result.ok) {
      return json({ ok: false, email, uid, error: result?.error || "Token refresh failed — no fallback available", fallback: true }, 200);
    }
    if (result.refresh_token && result.refresh_token !== originalRefreshToken) {
      await this.updateRefreshToken(email, result.refresh_token);
    }

    // Reserve before the non-idempotent consume call. A definite 4xx releases
    // the reservation; an unknown outcome keeps it so no retry can reuse the
    // account or silently consume another license slot.
    cooldowns[email] = now + COOLDOWN_MS;
    await this.ctx.storage.put("account_cooldowns", cooldowns);

    let consumption;
    try {
      consumption = await consumeSwitch(this.env, identityOf(body), email);
    } catch (error) {
      if (error instanceof QuotaError && error.status >= 400 && error.status < 500) {
        delete cooldowns[email];
        await this.ctx.storage.put("account_cooldowns", cooldowns);
      }
      throw error;
    }

    const switchedAt = Date.now();
    cooldowns[email] = switchedAt + COOLDOWN_MS;
    await this.ctx.storage.put("account_cooldowns", cooldowns);

    let accepted = null;
    const projectId = projectIdOf(body);
    if (projectId && result.id_token) {
      const acceptance = await acceptLovableInvite(projectId, result.id_token);
      accepted = acceptance.ok;
    }

    const cooldownUntil = new Date(cooldowns[email]).toISOString();
    return json({
      success: true,
      ok: true,
      email,
      poolEmail: email,
      poolToken: result.id_token,
      uid: uid || result.user_id || "",
      id_token: result.id_token,
      refresh_token: result.refresh_token,
      expires_in: result.expires_in,
      expires_at: Math.floor(Date.now() / 1000) + result.expires_in,
      credits: 10,
      switchCount: 1,
      projectId: projectId || null,
      accepted,
      switch_id: consumption.switch_id,
      switched_at: new Date(switchedAt).toISOString(),
      cooldown_until: cooldownUntil,
      daily_switch_limit: consumption.daily_switch_limit,
      switches_remaining: consumption.switches_remaining,
      switches_used_in_window: consumption.switches_used_in_window,
      next_switch_available_at: consumption.next_switch_available_at,
      resets_in_seconds: consumption.resets_in_seconds,
      quota: consumption,
    });
  }
}

export default {
  async scheduled(_event, env, _ctx) {
    const pool = coordinator(env);
    if (!pool) {
      console.error("FoxGEN scheduled keep-alive skipped: coordinator not configured");
      return;
    }
    const response = await pool.fetch("https://coordinator.internal/scheduled-keepalive", {
      method: "POST",
      headers: { "X-FoxGEN-Scheduled": "1" },
    });
    if (!response.ok) console.error("FoxGEN scheduled keep-alive failed");
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    if ((url.pathname === "/" || url.pathname === "/health") && request.method === "GET") {
      return json({ ok: true, service: "FoxGEN Pool Worker v4", additions: "Happy Little quota + durable 24h 5m cooldown", ts: Date.now() });
    }

    if (url.pathname === "/quota") {
      if (request.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);
      try {
        const body = await bodyJson(request);
        return json(await readQuota(identityOf(body)));
      } catch (error) {
        if (error instanceof QuotaError) return quotaFailure(error);
        return json({ ok: false, error: "license_service_unavailable" }, 503);
      }
    }

    const isRootSwitch = url.pathname === "/" && request.method === "POST";
    if (ACCOUNT_ROUTES.has(url.pathname) || isRootSwitch) {
      const pool = coordinator(env);
      if (!pool) return json({ ok: false, error: "pool_coordinator_not_configured" }, 503);
      const forwarded = new Request(`https://coordinator.internal${isRootSwitch ? "/switch" : url.pathname}${url.search}`, request);
      return pool.fetch(forwarded);
    }

    return json({ ok: false, error: "Unknown endpoint" }, 404);
  },
};
