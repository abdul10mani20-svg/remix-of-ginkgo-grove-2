import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const read = (file: string) => readFileSync("extension/scripts/" + file, "utf8");
const coreContext: Record<string, any> = {};
runInNewContext(read("shared/dual-mode-core.js"), coreContext);
const core = coreContext["LXDualMode"];

describe("Rolling switch countdown rules", () => {
  it("returns each slot exactly 24 hours and five minutes after use", () => {
    expect(core.SWITCH_WINDOW_MS).toBe((24 * 60 + 5) * 60 * 1000);
    const used = Date.parse("2026-12-04T10:00:00Z");
    const q = core.normalizeQuota({ limit: 2, remaining: 0, active_switches: [{ used_at: "2026-12-04T10:00:00Z" }, { used_at: "2026-12-04T12:00:00Z" }] });
    expect(q.resets).toEqual([Date.parse("2026-12-05T10:05:00Z"), Date.parse("2026-12-05T12:05:00Z")]);
    expect(core.quotaAt(q, used + core.SWITCH_WINDOW_MS - 1).remaining).toBe(0);
    expect(core.quotaAt(q, used + core.SWITCH_WINDOW_MS).remaining).toBe(1);
    expect(core.quotaAt(q, Date.parse("2026-12-05T12:05:00Z")).remaining).toBe(2);
  });
  it("ticks down from five hours to three after two hours", () => {
    const now = Date.parse("2026-12-04T10:00:00Z");
    expect(core.formatCountdown(now + 5 * 3600000, now)).toBe("5h 0m 0s");
    expect(core.formatCountdown(now + 5 * 3600000, now + 2 * 3600000)).toBe("3h 0m 0s");
    expect(core.formatCountdown(now, now)).toBe("Ready now");
  });
});

function renewalFixture(age = 50 * 60 * 1000) {
  let listener: any;
  const state: Record<string, any> = { trivis_lic_ok: true, trivis_license_key: "fixture-license", zokys_pool_access_token: "old-pool", zokys_pool_refresh_token: "fixture-refresh", zokys_pool_token_email: "pool@example.test", zokys_pool_token_at: Date.now() - age };
  const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ ok: true, id_token: "renewed-pool", refresh_token: "renewed-refresh" }) }));
  const context = { AbortController, setTimeout, clearTimeout, fetch, chrome: {
    runtime: { id: "fixture-extension", onMessage: { addListener: (fn: any) => { listener = fn; } } },
    storage: { local: { get: async () => ({ ...state }), set: async (data: Record<string, any>) => { Object.assign(state, data); } } },
  } };
  runInNewContext(read("shared/license-policy.js"), context);
  runInNewContext(read("session-refresh-background.js"), context);
  const sender = { id: "fixture-extension", tab: { url: "https://lovable.dev/projects/fixture" } };
  return { state, fetch, listener: () => listener, run: (force = false) => new Promise<any>(reply => listener({ type: "LX_REFRESH_POOL", force }, sender, reply)) };
}

describe("Selected account renewal without switches", () => {
  it("renews at fifty minutes through the existing refresh endpoint only", async () => {
    const f = renewalFixture();
    expect(await f.run()).toEqual({ ok: true, selected: true });
    expect(f.fetch).toHaveBeenCalledWith("https://shiny-star-dc3a.abdul10mani20.workers.dev/refresh", expect.objectContaining({ body: JSON.stringify({ refresh_token: "fixture-refresh" }) }));
    expect(f.state["zokys_pool_access_token"]).toBe("renewed-pool");
    expect(f.fetch).toHaveBeenCalledTimes(1);
  });
  it("does not refresh before fifty minutes", async () => {
    const f = renewalFixture(50 * 60 * 1000 - 10000);
    expect(await f.run()).toEqual({ ok: true, selected: true });
    expect(f.fetch).not.toHaveBeenCalled();
  });
  it("retains the selected session on renewal failure", async () => {
    const f = renewalFixture(); f.fetch.mockRejectedValueOnce(new Error("offline"));
    expect(await f.run()).toEqual({ ok: false, selected: true });
    expect(f.state["zokys_pool_access_token"]).toBe("old-pool");
    expect(f.state["zokys_pool_refresh_token"]).toBe("fixture-refresh");
  });
  it("never resurrects the pool session after a concurrent return to main", async () => {
    const f = renewalFixture();
    f.fetch.mockImplementationOnce(async () => { delete f.state["zokys_pool_access_token"]; return { ok: true, json: async () => ({ ok: true, id_token: "late-token", refresh_token: "late-refresh" }) }; });
    expect(await f.run()).toEqual({ ok: false, selected: false });
    expect(f.state["zokys_pool_access_token"]).toBeUndefined();
  });
  it("blocks renewal with an expired license even with switches remaining", async () => {
    const f = renewalFixture(); f.state["trivis_lic_expires"] = "2000-01-01T00:00:00Z";
    expect((await f.run()).ok).toBe(false); expect(f.fetch).not.toHaveBeenCalled();
  });
  it("coalesces concurrent renewal requests", async () => {
    const f = renewalFixture(); await Promise.all([f.run(), f.run(true)]);
    expect(f.fetch).toHaveBeenCalledTimes(1);
  });
  it("does not lose a forced 401 renewal behind an in-flight freshness check", async () => {
    const f = renewalFixture(1000); await Promise.all([f.run(), f.run(true)]);
    expect(f.fetch).toHaveBeenCalledTimes(1);
    expect(f.state["zokys_pool_access_token"]).toBe("renewed-pool");
  });
  it("does not accept renewal messages from foreign pages", () => {
    const f = renewalFixture(); const reply = vi.fn();
    expect(f.listener()({ type: "LX_REFRESH_POOL" }, { id: "fixture-extension", url: "https://evil.test" }, reply)).toBe(false);
    expect(reply).not.toHaveBeenCalled();
  });
});