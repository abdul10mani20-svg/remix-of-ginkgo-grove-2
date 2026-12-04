import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const worker = readFileSync("extension/scripts/k9m2vx.js", "utf8");
function section(source: string, start: string, end: string) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error("Missing tested handler");
  return source.slice(from, to);
}
const silent = { log() {}, warn() {}, error() {} };

describe("License checks on the original background path", () => {
  async function check(expiry: string, now: number) {
    const clear = vi.fn(async () => {});
    const scope: Record<string, any> = { Number, Date: { parse: Date.parse, now: () => now }, OK_KEY: "ok", TOKEN_KEY: "key", EXP_KEY: "expiry", LOCK_FLAG_KEY: "lock", clearLicense: clear,
      chrome: { storage: { local: { get: async () => ({ ok: true, key: "fixture-key", expiry }) } } } };
    runInNewContext(section(worker, "async function isLicensed()", "async function clearLicense()"), scope);
    return { active: await scope["isLicensed"](), clear };
  }
  it("blocks exactly at license expiry", async () => {
    const expiry = "2026-12-05T10:00:00Z";
    expect((await check(expiry, Date.parse(expiry) - 1)).active).toBe(true);
    expect((await check(expiry, Date.parse(expiry))).active).toBe(false);
  });
  it("never treats an unreadable expiry as an unlimited license", async () => {
    const result = await check("invalid", Date.now());
    expect(result.active).toBe(false);
    expect(result.clear).toHaveBeenCalledTimes(1);
  });
});

describe("No session mutation on a refused manual switch", () => {
  async function manual(status: number, data: Record<string, unknown>) {
    const set = vi.fn(async () => {});
    const fetch = vi.fn(async (_url: string, _request: { body: string }) => ({ status, json: async () => data }));
    const scope: Record<string, any> = { isLicensed: async () => true, deviceId: async () => "fixture-device", extractProjectId: () => "fixture-project", TOKEN_KEY: "trivis_license_key", AbortController, setTimeout, clearTimeout, fetch, console: silent,
      chrome: { storage: { local: { get: async () => ({ trivis_license_key: "fixture-license" }), set } } } };
    runInNewContext(section(worker, "async function executeAccountSwitch(", "/* ── Inject pool JWT"), scope);
    return { result: await scope["executeAccountSwitch"]("https://lovable.dev/projects/fixture-project"), set, fetch };
  }
  it("blocks an HTTP error even when its body contains token-shaped fields", async () => {
    const r = await manual(500, { ok: true, email: "pool@example.test", id_token: "fixture-token" });
    expect(r.result.ok).toBe(false);
    expect(r.set).not.toHaveBeenCalled();
  });
  it("blocks exhausted switches and sends the active license key", async () => {
    const r = await manual(429, { ok: false, error: "No switches available" });
    expect(r.result).toEqual({ ok: false, error: "No switches available", quota_exhausted: true });
    expect(r.set).not.toHaveBeenCalled();
    const request = r.fetch.mock.calls[0];
    if (!request) throw new Error("Missing switch request");
    expect(JSON.parse(request[1].body)).toMatchObject({ license_key: "fixture-license", licenseKey: "fixture-license" });
  });
});

describe("Automatic switching uses the same licensing and HTTP guards", () => {
  async function automatic(licensed: boolean, httpOk = true) {
    const state: Record<string, unknown> = { trivis_license_key: "fixture-license" };
    const writes: Record<string, unknown>[] = [];
    const fetch = vi.fn(async (_url: string, _request: { body: string }) => ({ status: httpOk ? 200 : 500, ok: httpOk, json: async () => ({ ok: true, id_token: "fixture-token", refresh_token: "fixture-refresh", email: "pool@example.test", expires_at: 2000000000 }) }));
    const result = await new Promise<Record<string, unknown>>(reply => {
      runInNewContext(section(worker, "function sameAccountEmail(", "async function acceptInviteAsPool(") + section(worker, "async function executeAccountSwitch(", "/* ── Inject pool JWT") + "(function(msg, _sender, sendResponse) {" + section(worker, '  if (msg.type === "FOXGEN_AUTO_SWITCH")', '  if (msg.type === "TRIVIS_LOCK_STATUS"') + "})(msg, sender, reply)", {
        msg: { type: "FOXGEN_AUTO_SWITCH" }, reply, isLicensed: async () => licensed, TOKEN_KEY: "trivis_license_key", FOXGEN_POOL_WORKER_URL_CONST: "https://shiny-star-dc3a.abdul10mani20.workers.dev/switch", AbortController, setTimeout, clearTimeout, fetch, console: silent,
        sender: { tab: { url: "https://lovable.dev/projects/fixture-project" } }, deviceId: async () => "fixture-device", extractProjectId: () => "fixture-project",
        LXMainAccount: { capture: async () => true }, chrome: { storage: { local: { get: async () => ({ ...state }), set: async (value: Record<string, unknown>) => { writes.push(value); Object.assign(state, value); } } }, tabs: { query: async () => [] } },
      });
    });
    return { result, fetch, writes };
  }
  it("does not request or consume a switch without an active license", async () => {
    const r = await automatic(false);
    expect(r.result["ok"]).toBe(false); expect(r.fetch).not.toHaveBeenCalled(); expect(r.writes).toEqual([]);
  });
  it("does not publish a session from an HTTP error", async () => {
    const r = await automatic(true, false);
    expect(r.result["ok"]).toBe(false); expect(r.writes).toEqual([]);
  });
  it("preserves refresh credentials and records a real automatic switch", async () => {
    const r = await automatic(true);
    expect(r.result["ok"]).toBe(true);
    expect(r.writes.find(value => value["zokys_pool_refresh_token"])).toMatchObject({ zokys_pool_refresh_token: "fixture-refresh", zokys_pool_token_expiry: 2000000000 });
    expect(r.writes.find(value => value["zokys_switch_at"])?.["zokys_switch_at"]).toBeGreaterThan(0);
    const request = r.fetch.mock.calls[0];
    if (!request) throw new Error("Missing automatic switch request");
    expect(JSON.parse(request[1].body)).toMatchObject({ license_key: "fixture-license", projectId: "fixture-project", exclude_email: "" });
  });
});

describe("Quota display cannot invent confirmed availability", () => {
  const scope: Record<string, any> = {};
  runInNewContext(readFileSync("extension/scripts/shared/dual-mode-core.js", "utf8"), scope);
  it("rejects health-only or empty replies as unknown rather than unlimited", () => {
    expect(scope["LXDualMode"].normalizeQuota({ ok: true, pool_size: 41 }).valid).toBe(false);
    expect(scope["LXDualMode"].normalizeQuota({}).valid).toBe(false);
  });
  it("keeps exact two-switch availability and exhausted zero distinct", () => {
    expect(scope["LXDualMode"].normalizeQuota({ ok: true, limit: 2, remaining: 2 })).toMatchObject({ valid: true, limit: 2, remaining: 2 });
    expect(scope["LXDualMode"].normalizeQuota({ ok: true, limit: 2, remaining: 0 })).toMatchObject({ valid: true, limit: 2, remaining: 0 });
  });
});

describe("Captured links cannot falsely complete invitations", () => {
  async function captured(accepted: boolean) {
    const writes: Record<string, unknown>[] = [];
    const result = await new Promise<Record<string, unknown>>(reply => {
      runInNewContext(section(worker, "function sameAccountEmail(", "async function acceptInviteAsPool(") + "(function(msg, sendResponse) {" + section(worker, '  if (msg.type === "FOXGEN_INVITE_LINK_CAPTURED")', '  /* ── FOXGEN_INVITE_SENT') + "})(msg, reply)", {
        msg: { type: "FOXGEN_INVITE_LINK_CAPTURED", projectId: "fixture-project", poolEmail: "pool@example.test", poolToken: "untrusted-fixture-token" }, reply, console: silent,
        acceptInviteAsPool: async (_project: string, token: string) => { expect(token).toBe("stored-fixture-token"); return accepted; },
        chrome: { storage: { local: { get: async () => ({ zokys_pool_access_token: "stored-fixture-token", zokys_pool_token_email: "pool@example.test" }), set: async (v: Record<string, unknown>, cb?: () => void) => { writes.push(v); cb?.(); } } }, tabs: { query: (_query: unknown, cb: (tabs: unknown[]) => void) => cb([]) } },
      });
    });
    return { result, writes };
  }
  it("keeps the selected session but leaves counters untouched on an unconfirmed invite", async () => {
    const r = await captured(false);
    expect(r.result).toEqual({ ok: true, accepted: false });
    expect(r.writes).toEqual([{ zokys_pool_session_dirty: true }]);
  });
  it("updates the existing counters only on confirmed acceptance", async () => {
    const r = await captured(true);
    expect(r.result).toEqual({ ok: true, accepted: true });
    expect(r.writes).toContainEqual({ zokys_pool_session_dirty: true });
  });
});

describe("Switch requests are not replayed after ambiguous failures", () => {
  async function retry(message: string) {
    const bar = readFileSync("extension/scripts/content/trivis-vx-bar.js", "utf8");
    const source = section(bar, "        var wakeRetries = 0;", "            /* ── Success path");
    const calls: string[] = [];
    runInNewContext(source + "}); } doSwitch();", {
      v: "https://lovable.dev/projects/fixture", hideSwitchShield() {}, toast() {},
      setTimeout: (fn: () => void) => queueMicrotask(fn),
      chrome: { runtime: { lastError: { message }, sendMessage: (msg: { type: string }, cb: (result?: unknown) => void) => { calls.push(msg.type); cb(); } } },
    });
    await new Promise<void>(resolve => queueMicrotask(resolve));
    return calls.filter(type => type === "TRIVIS_SWITCH_ACCOUNT").length;
  }
  it("never repeats a switch whose reply was lost", async () => {
    expect(await retry("The message port closed before a response was received")).toBe(1);
  });
  it("retries a missing receiver at most once", async () => {
    expect(await retry("Could not establish connection. Receiving end does not exist.")).toBe(2);
  });
});

describe("Different Firebase accounts do not share a cached session", () => {
  const patch = readFileSync("extension/scripts/content/zokys-pool-fetch-patch.js", "utf8");
  function session() {
    const fetch = vi.fn(async (_url: string, _request: { body: string }) => ({ ok: true, status: 200 }));
    const logs: string[] = [];
    const scope: Record<string, any> = { _sessionSyncedProject: null, _sessionSyncedTokenHash: null, _sessionSyncing: false, _sessionSyncPromise: null, _origFetch: fetch, EKLAS_BASE: "https://io.eklas.dev", EKLAS_LICENSE_KEY: "fixture-license", log: (text: string) => logs.push(text) };
    runInNewContext(section(patch, "  function tokenIdentity(", "  /* ── get pool token") + section(patch, "  function ensureSession(", "  function eklasChat("), scope);
    return { fetch, logs, send: (token: string) => scope["ensureSession"]("fixture-project", token) };
  }
  it("re-handshakes for different tokens with an identical header prefix", async () => {
    const f = session();
    await f.send("same-fixture-jwt-header.account-one");
    await f.send("same-fixture-jwt-header.account-two");
    expect(f.fetch).toHaveBeenCalledTimes(2);
    const second = f.fetch.mock.calls[1];
    if (!second) throw new Error("Missing second session handshake");
    expect(JSON.parse(second[1].body)["token"]).toBe("same-fixture-jwt-header.account-two");
    expect(f.logs.every(text => !text.includes("same-fixture-jwt-header") && !text.includes("fixture-license"))).toBe(true);
  });
  it("does not reuse an in-flight handshake from another account", async () => {
    const f = session();
    await Promise.all([f.send("same-fixture-jwt-header.account-one"), f.send("same-fixture-jwt-header.account-two")]);
    expect(f.fetch).toHaveBeenCalledTimes(2);
  });
  it("reuses the same account's confirmed session without unnecessary handshakes", async () => {
    const f = session();
    await f.send("same-account-fixture-token"); await f.send("same-account-fixture-token");
    expect(f.fetch).toHaveBeenCalledTimes(1);
  });
});
describe("Switch finishing steps survive a same-account renewal", () => {
  async function finish(renewal: "same" | "other" | "none") {
    const state: Record<string, unknown> = { trivis_license_key: "fixture-license" };
    const writes: Record<string, unknown>[] = [];
    const injected: unknown[][] = [];
    const messages: string[] = [];
    let scripts = 0;
    const fetch = vi.fn(async () => ({ status: 200, ok: true, json: async () => ({ ok: true, id_token: "fixture-token", refresh_token: "fixture-refresh", email: "Pool@Example.test", uid: "fixture-uid", expires_at: 2000000000 }) }));
    const scope: Record<string, any> = {
      isLicensed: async () => true, deviceId: async () => "fixture-device", extractProjectId: () => "fixture-project", TOKEN_KEY: "trivis_license_key",
      AbortController, setTimeout, clearTimeout, fetch, console: silent, LXMainAccount: { capture: async () => true },
      injectPoolPatchIntoTab: async () => {},
      chrome: {
        storage: { local: { get: async () => ({ ...state }), set: async (value: Record<string, unknown>) => { writes.push(value); Object.assign(state, value); } } },
        tabs: { query: async () => [{ id: 3, url: "https://lovable.dev/projects/fixture-project" }], sendMessage: (_id: number, msg: { type: string }) => { messages.push(msg.type); } },
        scripting: { executeScript: async (details: { args?: unknown[] }) => {
          scripts += 1;
          // A renewal lands while the original finishing steps are still running.
          if (scripts === 1 && renewal === "same") Object.assign(state, { zokys_pool_access_token: "renewed-fixture-token" });
          if (scripts === 1 && renewal === "other") Object.assign(state, { zokys_pool_access_token: "other-fixture-token", zokys_pool_token_email: "other@example.test" });
          if (details.args) injected.push(details.args);
          return [];
        } },
      },
    };
    runInNewContext(section(worker, "function sameAccountEmail(", "async function acceptInviteAsPool(") + section(worker, "async function executeAccountSwitch(", "/* ── Inject pool JWT"), scope);
    const result = await scope["executeAccountSwitch"]("https://lovable.dev/projects/fixture-project");
    await vi.waitFor(() => { if (renewal !== "other") expect(injected).toHaveLength(1); });
    await new Promise(resolve => setTimeout(resolve, 20));
    return { result, writes, injected, messages };
  }
  it("still invites, completes and injects the renewed token for the same account", async () => {
    const r = await finish("same");
    expect(r.result.ok).toBe(true);
    expect(r.messages).toContain("ZOKYS_AUTO_INVITE_POOL");
    expect(r.writes).toContainEqual(expect.objectContaining({ zokys_switch_step: "done", zokys_switch_pending: false }));
    expect(r.injected).toEqual([["renewed-fixture-token", "Pool@Example.test", "fixture-uid"]]);
  });
  it("runs the original finishing steps unchanged without a renewal", async () => {
    const r = await finish("none");
    expect(r.injected).toEqual([["fixture-token", "Pool@Example.test", "fixture-uid"]]);
  });
  it("lets a newer switch to another account win", async () => {
    const r = await finish("other");
    expect(r.messages).not.toContain("ZOKYS_AUTO_INVITE_POOL");
    expect(r.writes.some(value => value["zokys_switch_step"] === "done")).toBe(false);
    expect(r.injected).toEqual([]);
  });
});
