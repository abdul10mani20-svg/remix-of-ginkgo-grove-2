import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const policySource = readFileSync("extension/scripts/shared/license-policy.js", "utf8");
const policyContext: Record<string, any> = {};
runInNewContext(policySource, policyContext);
const active = policyContext["LXLicensePolicy"].active as (state: Record<string, unknown>, now?: number) => boolean;
const licensed = { trivis_lic_ok: true, trivis_license_key: "fixture-license", trivis_lic_expires: "2099-01-01T00:00:00Z" };

describe("Happy Little feature licensing", () => {
  it("allows an active license even when no switches remain", () => {
    expect(active({ ...licensed, remaining_switches: 0 })).toBe(true);
  });
  it("requires a license key, not just a stored success flag", () => {
    expect(active({ trivis_lic_ok: true })).toBe(false);
  });
  it("blocks revoked licenses", () => {
    expect(active({ ...licensed, trivis_lic_ok: false })).toBe(false);
  });
  it("blocks at the precise expiry boundary", () => {
    const expiry = Date.parse(licensed.trivis_lic_expires);
    expect(active(licensed, expiry - 1)).toBe(true);
    expect(active(licensed, expiry)).toBe(false);
  });
  it("rejects malformed expiry instead of granting unlimited time", () => {
    expect(active({ ...licensed, trivis_lic_expires: "invalid" })).toBe(false);
  });
  it("preserves active non-expiring licenses", () => {
    expect(active({ trivis_lic_ok: "1", trivis_license_key: "fixture-license" })).toBe(true);
  });
  it("respects the existing administrator lock", () => {
    expect(active({ ...licensed, zokys_extension_locked: true })).toBe(false);
  });
});

const background = readFileSync("extension/scripts/main-account-background.js", "utf8");
const snapshot = { origin: "https://lovable.dev", local: {}, rows: [{ fbase_key: "firebase:authUser:test:[DEFAULT]", value: { uid: "main-fixture", email: "main@example.test", stsTokenManager: { accessToken: "main-fixture-token", refreshToken: "main-fixture-refresh" } } }] };
function sessionFixture() {
  const state: Record<string, any> = {};
  let listener: any;
  const removed: string[] = [];
  const reload = vi.fn(async () => {});
  const script = vi.fn(async (request: any) => [{ result: request.args[0] === "capture" ? structuredClone(snapshot) : true }]);
  const cookies = [{ name: "session", value: "main-cookie-fixture", domain: "lovable.dev", path: "/", secure: true, httpOnly: true, sameSite: "lax", storeId: "0", hostOnly: true, session: true }];
  const cookieSet = vi.fn(async (details: any) => details);
  const context: Record<string, any> = { URL, console, setTimeout, chrome: {
    runtime: { id: "fixture-extension", onMessage: { addListener: (fn: any) => { listener = fn; } } },
    storage: { local: {
      get: async (keys: string | string[]) => Object.fromEntries((typeof keys === "string" ? [keys] : keys).map(k => [k, state[k]])),
      set: async (data: Record<string, any>) => { Object.assign(state, data); },
      remove: async (keys: string | string[]) => { for (const key of typeof keys === "string" ? [keys] : keys) { removed.push(key); delete state[key]; } },
    } },
    tabs: { query: async () => [{ id: 7, url: "https://lovable.dev/projects/fixture-project" }], reload, sendMessage: vi.fn(async () => {}) },
    scripting: { executeScript: script },
    cookies: { getAll: async () => cookies, set: cookieSet, remove: vi.fn(async () => {}) },
  } };
  runInNewContext(background, context);
  const restore = () => new Promise<any>(resolve => listener({ type: "ZOKYS_RESTORE_MAIN_ACCOUNT" }, { id: "fixture-extension", tab: { id: 7, url: "https://lovable.dev/projects/fixture-project" } }, resolve));
  return { context, state, removed, reload, script, cookieSet, restore, listener: () => listener };
}

describe("Return to the original main account", () => {
  it("captures before switching and never replaces the main backup with a pool session", async () => {
    const f = sessionFixture();
    expect(await f.context["LXMainAccount"].capture()).toBe(true);
    const backup = structuredClone(f.state["zokys_main_auth_backup"]);
    f.state["zokys_pool_access_token"] = "pool-fixture";
    await f.context["LXMainAccount"].capture();
    expect(f.state["zokys_main_auth_backup"]).toEqual(backup);
    expect(f.script).toHaveBeenCalledTimes(1);
  });
  it("restores original auth, clears pool refresh credentials, then reloads the original page", async () => {
    const f = sessionFixture();
    await f.context["LXMainAccount"].capture();
    f.state["zokys_pool_access_token"] = "pool-fixture";
    f.state["zokys_pool_refresh_token"] = "pool-refresh-fixture";
    expect(await f.restore()).toEqual({ ok: true });
    const restoreRequest = f.script.mock.calls[1]?.[0];
    expect(restoreRequest?.args).toEqual(["restore", snapshot]);
    expect(f.cookieSet).toHaveBeenCalledWith(expect.objectContaining({ name: "session", value: "main-cookie-fixture" }));
    expect(f.state["zokys_pool_access_token"]).toBeUndefined();
    expect(f.state["zokys_pool_refresh_token"]).toBeUndefined();
    expect(f.state["zokys_switch_pending"]).toBe(false);
    await vi.waitFor(() => expect(f.reload).toHaveBeenCalledWith(7));
  });
  it("keeps the original backup and pool state when restoration fails", async () => {
    const f = sessionFixture();
    await f.context["LXMainAccount"].capture();
    f.state["zokys_pool_access_token"] = "pool-fixture";
    f.script.mockResolvedValueOnce([{ result: false }]);
    expect((await f.restore()).ok).toBe(false);
    expect(f.state["zokys_main_auth_backup"]).toBeDefined();
    expect(f.state["zokys_pool_access_token"]).toBe("pool-fixture");
    expect(f.reload).not.toHaveBeenCalled();
  });
  it("reports a missing backup instead of claiming the pool account is the main account", async () => {
    const f = sessionFixture();
    expect((await f.restore()).ok).toBe(false);
    expect(f.script).not.toHaveBeenCalled();
    expect(f.reload).not.toHaveBeenCalled();
  });
  it("rejects restoration messages from foreign pages", () => {
    const f = sessionFixture();
    const reply = vi.fn();
    expect(f.listener()({ type: "ZOKYS_RESTORE_MAIN_ACCOUNT" }, { id: "fixture-extension", tab: { id: 7, url: "https://evil.test" } }, reply)).toBe(false);
    expect(reply).not.toHaveBeenCalled();
  });
});

const protectedPolicy = execFileSync("bun", ["-e", 'import {protect} from "./scripts/protect-extension.mjs"; console.log(protect(await Bun.file("extension/scripts/shared/license-policy.js").text()));'], { encoding: "utf8" });
describe("Protected build parity", () => {
  it("executes the same license decisions without runtime code evaluation", () => {
    const context: Record<string, any> = {};
    runInNewContext(protectedPolicy, context, { timeout: 5000 });
    for (const state of [licensed, { ...licensed, trivis_lic_ok: false }, { ...licensed, trivis_lic_expires: "2000-01-01" }, { ...licensed, remaining_switches: 0 }]) {
      expect(context["LXLicensePolicy"].active(state)).toBe(active(state));
    }
  });
  it("keeps Chrome serialized functions executable outside obfuscator closures", () => {
    const source = 'globalThis.injected={func:function(value){return "original_session_"+value;}};';
    const protectedCode = execFileSync("bun", ["-e", 'import {protect} from "./scripts/protect-extension.mjs"; console.log(protect(' + JSON.stringify(source) + '));'], { encoding: "utf8" });
    const context: Record<string, any> = {};
    runInNewContext(protectedCode, context);
    expect(runInNewContext("(" + context["injected"].func.toString() + ")('main')")).toBe("original_session_main");
  });
});
