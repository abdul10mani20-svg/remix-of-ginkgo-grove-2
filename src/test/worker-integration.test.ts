// @vitest-environment node
// @ts-expect-error Standalone Worker JavaScript is intentionally outside the app TS graph.
import worker, { PoolCoordinator } from "../../worker/index.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const identity = { license_key: "FIXTURE-LICENSE-KEY", device_id: "fixture-device-id" };
const adminKey = "fixture-admin-".padEnd(40, "x");
const maintenanceKey = "fixture-maintenance-".padEnd(40, "x");
const accounts = [
  { email: "one@example.test", uid: "uid-one", refresh_token: "refresh-one" },
  { email: "two@example.test", uid: "uid-two", refresh_token: "refresh-two" },
];
const unlimited = { daily_switch_limit: null, switches_remaining: null, switches_used_in_window: 0, next_switch_available_at: null, resets_in_seconds: 0 };

function storageFixture() {
  const values = new Map<string, unknown>();
  return {
    values,
    async get(key: string) { return values.get(key); },
    async put(key: string, value: unknown) { values.set(key, structuredClone(value)); },
  };
}

function environment() {
  const storage = storageFixture();
  let queue: Promise<unknown> = Promise.resolve();
  const ctx = { storage, blockConcurrencyWhile: (callback: () => Promise<Response>) => {
    const result = queue.then(callback, callback);
    queue = result.then(() => undefined, () => undefined);
    return result;
  } };
  const env: Record<string, unknown> = {
    ACCOUNT_POOL_JSON: JSON.stringify(accounts),
    LICENSE_ADMIN_KEY: adminKey,
    MAINTENANCE_KEY: maintenanceKey,
    KEEPALIVE_DELAY_MS: 0,
  };
  const pool = new PoolCoordinator(ctx, env);
  env["POOL_COORDINATOR"] = {
    idFromName: (name: string) => name,
    get: () => ({ fetch: (input: Request | string, init?: RequestInit) => pool.fetch(input instanceof Request ? input : new Request(input, init)) }),
  };
  return { env, pool, storage };
}

function request(path: string, body: unknown = {}, headers: Record<string, string> = {}) {
  return new Request(`https://worker.example${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function licenseReply(fetcher: ReturnType<typeof vi.fn>, consume?: (body: any) => Record<string, unknown>) {
  fetcher.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/licenses/verify")) return Response.json({ valid: true, ...unlimited });
    if (url.endsWith("/licenses/consume-switch")) {
      const body = JSON.parse(String(init?.body));
      return Response.json({ ok: true, allowed: true, switch_id: "fixture-switch", ...unlimited, ...(consume?.(body) || {}) });
    }
    throw new Error(`Unexpected request: ${url}`);
  });
}

beforeEach(() => vi.restoreAllMocks());

describe("Complete Worker preserves baseline contracts", () => {
  it("keeps health and exact PUT invite acceptance", async () => {
    const { env } = environment();
    const health = await worker.fetch(new Request("https://worker.example/health"), env);
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ ok: true, service: "FoxGEN Pool Worker v4" });

    const fetcher = vi.fn(async () => Response.json({ accepted: true }));
    vi.stubGlobal("fetch", fetcher);
    const response = await worker.fetch(request("/accept", { projectId: "fixture-project", email: "one@example.test", poolToken: "selected-token" }), env);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, projectId: "fixture-project" });
    expect(fetcher).toHaveBeenCalledWith("https://api.lovable.dev/projects/fixture-project/collaborators/accept-invite", expect.objectContaining({ method: "PUT", body: "{}" }));
  });

  it("never falls back to the first account for a mismatched tokenless accept", async () => {
    const { env } = environment();
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const response = await worker.fetch(request("/accept", { projectId: "fixture-project", email: "missing@example.test" }, { "X-Maintenance-Key": maintenanceKey }), env);
    expect(response.status).toBe(409);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("refreshes an existing token without reading or consuming switch quota", async () => {
    const { env, storage } = environment();
    const fetcher = vi.fn(async () => Response.json({ id_token: "renewed-id", refresh_token: "rotated-refresh", expires_in: "3600", user_id: "uid-one" }));
    vi.stubGlobal("fetch", fetcher);
    const response = await worker.fetch(request("/refresh", { refresh_token: "refresh-one" }), env);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, id_token: "renewed-id", refresh_token: "rotated-refresh" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect((storage.values.get("accounts") as any[])[0].refresh_token).toBe("rotated-refresh");
  });

  it("protects maintenance and email-only credential release", async () => {
    const { env } = environment();
    const debug = await worker.fetch(new Request("https://worker.example/debug"), env);
    expect(debug.status).toBe(401);
    const refresh = await worker.fetch(request("/refresh", { email: "one@example.test" }), env);
    expect(refresh.status).toBe(401);
  });

  it("loads every account from size-limited protected JSON chunks", async () => {
    const { env } = environment();
    delete env["ACCOUNT_POOL_JSON"];
    env["ACCOUNT_POOL_JSON_1"] = JSON.stringify([accounts[0]]);
    env["ACCOUNT_POOL_JSON_2"] = JSON.stringify([accounts[1]]);
    const response = await worker.fetch(new Request("https://worker.example/debug", {
      headers: { "X-Maintenance-Key": maintenanceKey },
    }), env);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.count).toBe(2);
    expect(body.accounts.map((account: any) => account.email)).toEqual(["one@example.test", "two@example.test"]);
  });
});

describe("Durable switch authorization and account cooldown", () => {
  it("returns a clean JSON refusal for a missing switch identity", async () => {
    const { env } = environment();
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const response = await worker.fetch(request("/switch", {}), env);
    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.json()).toMatchObject({ ok: false, allowed: false, error: "invalid_request" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("returns exact quota and uses the same device identity", async () => {
    const { env } = environment();
    const exact = { daily_switch_limit: 2, switches_remaining: 2, switches_used_in_window: 0, next_switch_available_at: null, resets_in_seconds: 0 };
    const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ valid: true, ...exact, license_key: identity.license_key }));
    vi.stubGlobal("fetch", fetcher);
    const response = await worker.fetch(request("/quota", identity), env);
    expect(await response.json()).toEqual({ ok: true, valid: true, ...exact });
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual(identity);
  });

  it("mints, consumes once, then performs the original invitation and returns a consistent token payload", async () => {
    const { env } = environment();
    const calls: string[] = [];
    const fetcher = vi.fn(async (url: string) => {
      calls.push(url);
      if (url.endsWith("/licenses/verify")) return Response.json({ valid: true, ...unlimited });
      if (url.startsWith("https://securetoken.googleapis.com/")) return Response.json({ id_token: "pool-id-token", refresh_token: "rotated-one", expires_in: "3600", user_id: "uid-one" });
      if (url.endsWith("/licenses/consume-switch")) return Response.json({ ok: true, allowed: true, switch_id: "switch-one", ...unlimited });
      if (url.endsWith("/collaborators/accept-invite")) return Response.json({ accepted: true });
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetcher);
    const response = await worker.fetch(request("/switch", { ...identity, projectId: "fixture-project" }), env);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, success: true, email: "one@example.test", id_token: "pool-id-token", poolToken: "pool-id-token", refresh_token: "rotated-one", accepted: true, switch_id: "switch-one" });
    expect(calls.map(url => url.includes("/licenses/verify") ? "verify" : url.includes("securetoken") ? "mint" : url.includes("consume-switch") ? "consume" : "invite")).toEqual(["verify", "mint", "consume", "invite"]);
    expect(fetcher.mock.calls.filter(call => String(call[0]).includes("consume-switch"))).toHaveLength(1);
  });

  it("blocks 0/2 before token minting or invitation", async () => {
    const { env } = environment();
    const reset = "2026-12-05T20:05:00.000Z";
    const exhausted = { daily_switch_limit: 2, switches_remaining: 0, switches_used_in_window: 2, next_switch_available_at: reset, resets_in_seconds: 86700 };
    const fetcher = vi.fn(async () => Response.json({ valid: true, ...exhausted }));
    vi.stubGlobal("fetch", fetcher);
    const response = await worker.fetch(request("/switch", identity), env);
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ message: "No switches available", switches_remaining: 0, next_switch_available_at: reset });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("selects a different account and enforces the exact 24h 5m cooldown", async () => {
    const { env, storage } = environment();
    const fetcher = vi.fn();
    licenseReply(fetcher);
    fetcher.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/licenses/verify")) return Response.json({ valid: true, ...unlimited });
      if (url.startsWith("https://securetoken.googleapis.com/")) return Response.json({ id_token: "pool-id", refresh_token: new URLSearchParams(String(init?.body)).get("refresh_token"), expires_in: "3600" });
      if (url.endsWith("/licenses/consume-switch")) return Response.json({ ok: true, allowed: true, switch_id: crypto.randomUUID(), ...unlimited });
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetcher);
    const first = await (await worker.fetch(request("/switch", identity), env)).json();
    const second = await (await worker.fetch(request("/switch", identity), env)).json();
    expect(first.email).toBe("one@example.test");
    expect(second.email).toBe("two@example.test");
    const third = await worker.fetch(request("/switch", identity), env);
    expect(third.status).toBe(429);
    expect(await third.json()).toMatchObject({ error: "account_cooldown" });
    const cooldowns = storage.values.get("account_cooldowns") as Record<string, number>;
    const firstAt = Date.parse(first.switched_at);
    expect((cooldowns[String(first.email)] ?? 0) - firstAt).toBe((24 * 60 + 5) * 60 * 1000);
  });

  it("does not bypass the excluded account when every other account is cooling", async () => {
    const { env, storage } = environment();
    storage.values.set("account_cooldowns", { "two@example.test": Date.now() + 60000 });
    const fetcher = vi.fn(async () => Response.json({ valid: true, ...unlimited }));
    vi.stubGlobal("fetch", fetcher);
    const response = await worker.fetch(request("/switch", { ...identity, exclude_email: "one@example.test" }), env);
    expect(response.status).toBe(429);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("releases the account reservation after a definite quota refusal", async () => {
    const { env, storage } = environment();
    const exhausted = { daily_switch_limit: 2, switches_remaining: 0, switches_used_in_window: 2, next_switch_available_at: "2026-12-05T20:05:00.000Z", resets_in_seconds: 86700 };
    const fetcher = vi.fn(async (url: string) => {
      if (url.endsWith("/licenses/verify")) return Response.json({ valid: true, ...unlimited });
      if (url.startsWith("https://securetoken.googleapis.com/")) return Response.json({ id_token: "pool-id", refresh_token: "refresh-one", expires_in: "3600" });
      if (url.endsWith("/licenses/consume-switch")) return Response.json({ ok: false, allowed: false, error: "daily_switch_limit_reached", ...exhausted }, { status: 429 });
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetcher);
    const response = await worker.fetch(request("/switch", identity), env);
    expect(response.status).toBe(429);
    expect(fetcher.mock.calls.filter(call => String(call[0]).includes("consume-switch"))).toHaveLength(1);
    expect(storage.values.get("account_cooldowns")).toEqual({});
  });

  it("serializes concurrent switches onto different accounts", async () => {
    const { env } = environment();
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/licenses/verify")) return Response.json({ valid: true, ...unlimited });
      if (url.startsWith("https://securetoken.googleapis.com/")) return Response.json({ id_token: "pool-id", refresh_token: new URLSearchParams(String(init?.body)).get("refresh_token"), expires_in: "3600" });
      if (url.endsWith("/licenses/consume-switch")) {
        await new Promise(resolve => setTimeout(resolve, 5));
        return Response.json({ ok: true, allowed: true, switch_id: crypto.randomUUID(), ...unlimited });
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetcher);
    const replies: Response[] = await Promise.all([
      worker.fetch(request("/switch", identity), env),
      worker.fetch(request("/switch", identity), env),
    ]);
    const bodies: any[] = await Promise.all(replies.map(response => response.json()));
    expect(new Set(bodies.map(body => body.email))).toEqual(new Set(["one@example.test", "two@example.test"]));
    expect(fetcher.mock.calls.filter(call => String(call[0]).includes("consume-switch"))).toHaveLength(2);
  });

  it("runs scheduled keepalive without consuming quota or changing cooldowns", async () => {
    const { env, storage } = environment();
    const fetcher = vi.fn(async (url: string) => {
      if (!url.startsWith("https://securetoken.googleapis.com/")) throw new Error(`Unexpected request: ${url}`);
      return Response.json({ id_token: "renewed", refresh_token: "refresh-one", expires_in: "3600" });
    });
    vi.stubGlobal("fetch", fetcher);
    await worker.scheduled({}, env, {});
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls.every(call => String(call[0]).startsWith("https://securetoken.googleapis.com/"))).toBe(true);
    expect(storage.values.get("account_cooldowns")).toBeUndefined();
    expect(storage.values.get("keepalive_log")).toMatchObject({ total: 2, ok: 2, failed: 0 });
  });

  it("never retries uncertain consumption or attempts an automatic rollback", async () => {
    const { env, storage } = environment();
    const fetcher = vi.fn(async (url: string) => {
      if (url.endsWith("/licenses/verify")) return Response.json({ valid: true, ...unlimited });
      if (url.startsWith("https://securetoken.googleapis.com/")) return Response.json({ id_token: "pool-id", refresh_token: "refresh-one", expires_in: "3600" });
      if (url.endsWith("/licenses/consume-switch")) throw new Error("connection outcome unknown");
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetcher);
    const response = await worker.fetch(request("/switch", identity), env);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: "consume_outcome_unknown" });
    expect(fetcher.mock.calls.filter(call => String(call[0]).includes("consume-switch"))).toHaveLength(1);
    expect(Object.keys(storage.values.get("account_cooldowns") as object)).toEqual(["one@example.test"]);
    expect(fetcher.mock.calls.some(call => String(call[0]).includes("rollback"))).toBe(false);
  });
});
