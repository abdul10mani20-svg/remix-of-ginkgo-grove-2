import { describe, expect, it, vi } from "vitest";
// @ts-expect-error Standalone Worker JavaScript is intentionally outside the app TS graph.
import { assertSwitchAvailable, consumeSwitch, quotaErrorResponse, readQuota } from "../../worker/license-quota.js";

const identity = { license_key: "FIXTURE-LICENSE-KEY", device_id: "fixture-device-id" };
const env = { LICENSE_ADMIN_KEY: "fixture-admin-".padEnd(40, "x") };
const quota = { daily_switch_limit: 2, switches_used_in_window: 0, switches_remaining: 2, next_switch_available_at: null, resets_in_seconds: 0 };
const reply = (data: unknown, status = 200) => Response.json(data, { status });

describe("Worker authoritative Happy Little quota adapter", () => {
  it("reads exact 2/2 without consuming a switch and binds the existing device", async () => {
    const fetcher = vi.fn(async () => reply({ valid: true, ...quota, license_key: identity.license_key, switch_logs: [{ device_id: "private-device" }] }));
    expect(await readQuota(identity, fetcher)).toEqual({ ok: true, valid: true, ...quota });
    const call = fetcher.mock.calls as unknown as [string, RequestInit][];
    expect(call[0]?.[0]).toBe("https://happy-little101.lovable.app/api/public/v1/licenses/verify");
    expect(JSON.parse(String(call[0]?.[1].body))).toEqual(identity);
    expect(call[0]?.[1].headers).toEqual({ "Content-Type": "application/json" });
  });

  it("consumes once with machine authorization and returns updated 1/2", async () => {
    const fetcher = vi.fn(async () => reply({ ok: true, allowed: true, switch_id: "fixture-switch", ...quota, switches_used_in_window: 1, switches_remaining: 1 }));
    expect(await consumeSwitch(env, identity, " Pool@Example.com ", fetcher)).toMatchObject({ allowed: true, switches_remaining: 1, daily_switch_limit: 2 });
    const call = fetcher.mock.calls as unknown as [string, RequestInit][];
    expect(call[0]?.[0]).toBe("https://happy-little101.lovable.app/api/public/v1/licenses/consume-switch");
    expect(call[0]?.[1].headers).toEqual({ "Content-Type": "application/json", "X-Admin-Key": env.LICENSE_ADMIN_KEY });
    expect(JSON.parse(String(call[0]?.[1].body))).toEqual({ ...identity, account_email: "pool@example.com" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("blocks 0/2 with HTTP 429 and the exact authority reset after 24h 5m", async () => {
    const switchedAt = Date.parse("2026-12-04T20:00:00Z");
    const reset = new Date(switchedAt + (24 * 60 + 5) * 60000).toISOString();
    expect(reset).toBe("2026-12-05T20:05:00.000Z");
    const denied = { ...quota, switches_used_in_window: 2, switches_remaining: 0, next_switch_available_at: reset, resets_in_seconds: 86700 };
    let error: unknown;
    try { assertSwitchAvailable(denied); } catch (caught) { error = caught; }
    const response = quotaErrorResponse(error);
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ message: "No switches available", next_switch_available_at: reset, resets_in_seconds: 86700 });
  });

  it("lets atomic consumption refuse a stale positive verification", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(reply({ valid: true, ...quota }))
      .mockResolvedValueOnce(reply({ ok: false, allowed: false, error: "daily_switch_limit_reached", ...quota, switches_used_in_window: 2, switches_remaining: 0 }, 429));
    assertSwitchAvailable(await readQuota(identity, fetcher));
    await expect(consumeSwitch(env, identity, "pool@example.com", fetcher)).rejects.toMatchObject({ status: 429, code: "daily_switch_limit_reached" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("preserves explicit null as unlimited rather than zero", async () => {
    const unlimited = { ...quota, daily_switch_limit: null, switches_remaining: null };
    const result = await readQuota(identity, async () => reply({ valid: true, ...unlimited }));
    expect(result.daily_switch_limit).toBeNull();
    expect(() => assertSwitchAvailable(result)).not.toThrow();
  });

  it.each([400, 401, 403, 429, 503])("preserves provider HTTP %i without inventing exhausted quota", async status => {
    await expect(consumeSwitch(env, identity, "pool@example.com", async () => reply({ error: "upstream_failure" }, status)))
      .rejects.toMatchObject({ status, code: "upstream_failure", quota: null });
  });

  it("never retries uncertain consumption or attempts an automatic rollback", async () => {
    const fetcher = vi.fn(async () => { throw new Error("connection lost after server committed"); });
    await expect(consumeSwitch(env, identity, "pool@example.com", fetcher)).rejects.toMatchObject({ status: 503, code: "consume_outcome_unknown" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("rejects missing device identity before any request", async () => {
    const fetcher = vi.fn();
    await expect(readQuota({ ...identity, device_id: "" }, fetcher)).rejects.toMatchObject({ status: 400 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("does not consume without the server-side admin secret", async () => {
    const fetcher = vi.fn();
    await expect(consumeSwitch({}, identity, "pool@example.com", fetcher)).rejects.toMatchObject({ status: 503, code: "license_admin_key_not_configured" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("never authorizes malformed or missing limits", async () => {
    await expect(readQuota(identity, async () => reply({ valid: true }))).rejects.toMatchObject({ status: 502 });
    await expect(readQuota(identity, async () => reply({ valid: true, ...quota, switches_remaining: 3 }))).rejects.toMatchObject({ status: 502 });
  });

  it("requires explicit consumption confirmation even with HTTP 200", async () => {
    await expect(consumeSwitch(env, identity, "pool@example.com", async () => reply({ ok: false, ...quota }))).rejects.toMatchObject({ status: 502 });
  });

  it("does not disclose private upstream data in browser errors", async () => {
    let error: unknown;
    try { await readQuota(identity, async () => reply({ error: "unauthorized", license_key: identity.license_key, admin: env.LICENSE_ADMIN_KEY }, 401)); } catch (caught) { error = caught; }
    const response = quotaErrorResponse(error);
    expect(await response.json()).toEqual({ ok: false, allowed: false, error: "unauthorized", message: "License service: unauthorized" });
  });
});