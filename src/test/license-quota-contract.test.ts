import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const scope: Record<string, any> = {};
runInNewContext(readFileSync("extension/scripts/shared/dual-mode-core.js", "utf8"), scope);
const core = scope["LXDualMode"];

describe("Uploaded Happy Little quota contract", () => {
  it("recognizes explicit null limits as unlimited without granting unknown responses", () => {
    expect(core.normalizeQuota({ ok: true, daily_switch_limit: null, switches_remaining: null })).toMatchObject({ valid: true, unlimited: true, limit: null, remaining: null });
    expect(core.normalizeQuota({ ok: true })).toMatchObject({ valid: false, unlimited: false });
  });
  it("reads the actual switches_remaining field without confusing it with used switches", () => {
    expect(core.normalizeQuota({ ok: true, daily_switch_limit: 4, switches_used_in_window: 1, switches_remaining: 3 })).toMatchObject({ valid: true, limit: 4, remaining: 3 });
  });
  it("reads switched_at and ignores expired historical admin logs", () => {
    const now = Date.now();
    const recent = new Date(now - 3600000).toISOString();
    const old = new Date(now - core.SWITCH_WINDOW_MS - 1000).toISOString();
    const q = core.normalizeQuota({ ok: true, daily_switch_limit: 2, switches_remaining: 1, switch_logs: [{ switched_at: recent }, { switched_at: old }] });
    expect(q.resets).toEqual([Date.parse(recent) + (24 * 60 + 5) * 60000]);
  });
  it("uses the existing device identity for Worker quota verification", async () => {
    let listener: any;
    const bodies: Record<string, unknown>[] = [];
    const state = { trivis_license_key: "fixture-license", lx_switch_history: null };
    runInNewContext(readFileSync("extension/scripts/dual-mode-background.js", "utf8"), {
      LXDualMode: core, deviceId: async () => "fixture-device-id",
      chrome: { runtime: { id: "fixture-extension", onMessage: { addListener: (fn: any) => { listener = fn; } } }, storage: { onChanged: { addListener() {} }, local: { get: (_keys: unknown, cb: (s: unknown) => void) => cb(state), set() {} } } },
      fetch: async (_url: string, request: { body: string }) => { bodies.push(JSON.parse(request.body)); return { status: 200, json: async () => ({ ok: true, daily_switch_limit: 2, switches_remaining: 2 }) }; },
    });
    const result = await new Promise<any>(reply => listener({ type: "LX_SWITCH_QUOTA" }, { id: "fixture-extension" }, reply));
    expect(result.ok).toBe(true);
    expect(bodies).toEqual([{ key: "fixture-license", license_key: "fixture-license", device_id: "fixture-device-id", deviceId: "fixture-device-id" }]);
  });
});