/**
 * Server-only Happy Little quota adapter. Not a Worker entry point.
 * Deliberately separate from baseline Firebase, pool and invite code.
 * No automatic retries: consume has no idempotency key in the verified API.
 */
const LICENSE_ORIGIN = "https://happy-little101.lovable.app";

export class QuotaError extends Error {
  constructor(status, code, quota = null) {
    super(code === "daily_switch_limit_reached" ? "No switches available" : `License service: ${code}`);
    this.name = "QuotaError";
    this.status = status;
    this.code = code;
    this.quota = quota;
  }
}

function identityBody(identity) {
  const key = String(identity?.license_key || "").trim();
  const device = String(identity?.device_id || "").trim();
  if (key.length < 16 || key.length > 100 || device.length < 8 || device.length > 512) {
    throw new QuotaError(400, "invalid_request");
  }
  return { license_key: key, device_id: device };
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

// Pick quota fields only. Verification echoes the license key; admin history
// includes account/device information. Neither belongs in a browser reply.
function quotaFields(data) {
  if (!data || typeof data !== "object") throw new QuotaError(502, "invalid_quota_response");
  const limit = data.daily_switch_limit;
  const remaining = data.switches_remaining;
  const used = data.switches_used_in_window;
  const unlimited = limit === null;
  if ((!unlimited && !count(limit)) || !count(used) ||
      (unlimited ? remaining !== null : !count(remaining) || remaining > limit || remaining !== Math.max(0, limit - used))) {
    throw new QuotaError(502, "invalid_quota_response");
  }
  const next = data.next_switch_available_at;
  const seconds = data.resets_in_seconds;
  if ((next !== null && (typeof next !== "string" || !Number.isFinite(Date.parse(next)))) || !count(seconds)) {
    throw new QuotaError(502, "invalid_quota_response");
  }
  return {
    daily_switch_limit: limit,
    switches_remaining: remaining,
    switches_used_in_window: used,
    next_switch_available_at: next,
    resets_in_seconds: seconds,
  };
}

function providerCode(data, fallback) {
  return typeof data?.error === "string" && /^[a-z_]{1,80}$/.test(data.error) ? data.error : fallback;
}

async function callLicense(operation, body, adminKey, fetchImpl) {
  const headers = { "Content-Type": "application/json" };
  if (adminKey) headers["X-Admin-Key"] = adminKey;
  let response;
  try {
    response = await fetchImpl(`${LICENSE_ORIGIN}/api/public/v1/licenses/${operation}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    // Log only the network failure and operation, never license/admin values.
    const diagnostic = error instanceof Error ? `${error.name}: ${error.message}` : "Unknown network error";
    console.error("Happy Little request failed", operation, diagnostic);
    // Unknown consume outcome must not trigger a replay or an automatic refund.
    throw new QuotaError(503, operation === "consume-switch" ? "consume_outcome_unknown" : "license_service_unavailable");
  }
  let data;
  try { data = await response.json(); } catch {
    throw new QuotaError(response.ok ? 502 : response.status, "invalid_license_response");
  }
  if (!response.ok) {
    const code = providerCode(data, "license_service_error");
    let quota = null;
    if (response.status === 429 && code === "daily_switch_limit_reached") {
      quota = quotaFields(data);
      if (quota.switches_remaining !== 0) throw new QuotaError(502, "invalid_quota_response");
    }
    // Preserve 400/401/403/429/503. Never relabel a machine-key or device
    // failure as exhausted customer quota.
    throw new QuotaError(response.status, code, quota);
  }
  return data;
}

/** Display/status read only. A positive read is never a reservation. */
export async function readQuota(identity, fetchImpl = fetch) {
  const data = await callLicense("verify", identityBody(identity), null, fetchImpl);
  if (data?.valid !== true || data?.ok === false || data?.allowed === false) {
    throw new QuotaError(403, providerCode(data, "invalid_or_expired_license"));
  }
  return { ok: true, valid: true, ...quotaFields(data) };
}

/** Optional early refusal; consumeSwitch is still required before token release. */
export function assertSwitchAvailable(quota) {
  const fields = quotaFields(quota);
  if (fields.switches_remaining === 0) {
    throw new QuotaError(429, "daily_switch_limit_reached", fields);
  }
}

/** Final atomic license authorization, AFTER a candidate has a valid token,
 * BEFORE returning that token or performing invitation side effects.
 * Account allocation/cooldown synchronization is the caller's separate job.
 */
export async function consumeSwitch(env, identity, accountEmail, fetchImpl = fetch) {
  const body = identityBody(identity);
  const email = String(accountEmail || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new QuotaError(400, "invalid_account_email");
  }
  const adminKey = env?.LICENSE_ADMIN_KEY;
  if (typeof adminKey !== "string" || adminKey.length < 32) throw new QuotaError(503, "license_admin_key_not_configured");
  const data = await callLicense("consume-switch", { ...body, account_email: email }, adminKey, fetchImpl);
  if (data?.ok !== true || data?.allowed !== true || typeof data?.switch_id !== "string" || !data.switch_id) {
    throw new QuotaError(502, "unconfirmed_switch_consumption");
  }
  return { ok: true, allowed: true, switch_id: data.switch_id, ...quotaFields(data) };
}

/** Only explicitly safe fields may cross from the Worker to the extension. */
export function quotaErrorResponse(error) {
  const known = error instanceof QuotaError;
  return Response.json({
    ok: false,
    allowed: false,
    error: known ? error.code : "license_service_unavailable",
    message: known ? error.message : "License service unavailable",
    ...(known && error.quota ? error.quota : {}),
  }, { status: known ? error.status : 503, headers: { "Cache-Control": "no-store" } });
}