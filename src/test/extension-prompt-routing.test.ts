import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const patch = readFileSync("extension/scripts/content/zokys-pool-fetch-patch.js", "utf8");
function section(source: string, start: string, end: string) {
  const from = source.indexOf(start), to = source.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error("Missing prompt routing section");
  return source.slice(from, to);
}

describe("Eklas session and prompt identity", () => {
  function fixture() {
    let selected = "main-fixture-token";
    let active = "";
    const calls: { endpoint: string; account: string; body: Record<string, unknown> }[] = [];
    const scope: Record<string, any> = {
      _relayQueue: Promise.resolve(), _poolToken: null, _poolSelected: false,
      _sessionSyncedProject: null, _sessionSyncedTokenHash: null,
      _sessionSyncing: false, _sessionSyncPromise: null,
      EKLAS_BASE: "https://fixture.invalid", EKLAS_LICENSE_KEY: "fixture-api-key",
      log() {}, requireLicense: async () => true, syntheticError: (reason: string) => { throw new Error(reason); },
      sessionStorage: { removeItem() {} }, checkMissingCollaborator() {},
      isPlaceholderPrompt: (text: string) => text === ".", isErrorTemplate: () => false,
      stripErrorFields: (o: unknown) => o,
      _origFetch: vi.fn(async (url: string, init: { body: string }) => {
        const body = JSON.parse(init.body) as Record<string, unknown>;
        const endpoint = url.endsWith("/session") ? "session" : "chat";
        if (endpoint === "session") active = String(body["token"]);
        calls.push({ endpoint, account: active, body });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    };
    runInNewContext(section(patch, "  function ensureSession(", "  /* ── dispatch via eklas") + section(patch, "  function tokenIdentity(", "  /* ── get pool token"), scope);
    const send = (text: string, fields: Record<string, unknown> = {}) => scope["relayWithSession"]("fixture-project", selected, text, fields);
    return { scope, calls, send, select: (token: string) => { selected = token; scope["_poolToken"] = token; scope["_poolSelected"] = true; } };
  }
  it("keeps each session handshake paired with its prompt during concurrent sends", async () => {
    const f = fixture();
    const first = f.send("Before switching");
    f.select("pool-fixture-token");
    const second = f.send("After switching");
    await Promise.all([first, second]);
    const chats = f.calls.filter(call => call.endpoint === "chat");
    // The prompt uses the identity selected when that request was submitted.
    expect(chats).toHaveLength(2);
    expect(chats[0]?.account).toBe(f.calls[0]?.account);
    expect(chats[1]?.account).toBe("pool-fixture-token");
    expect(f.calls.map(call => call.endpoint)).toEqual(["session", "chat", "session", "chat"]);
  });
  it("does not send a prompt after an unsuccessful handshake", async () => {
    const f = fixture();
    f.scope["_origFetch"] = vi.fn(async () => new Response("{}", { status: 401 }));
    await expect(f.send("Rejected session prompt")).rejects.toThrow("401");
    expect(f.scope["_origFetch"]).toHaveBeenCalledTimes(1);
  });
  it("recovers the send queue after a failed session", async () => {
    const f = fixture();
    const fetch = f.scope["_origFetch"];
    f.scope["_origFetch"] = vi.fn(async () => { throw new Error("Session network fixture"); });
    await expect(f.send("Failed prompt")).rejects.toThrow("Session network fixture");
    f.scope["_origFetch"] = fetch;
    f.select("pool-fixture-token");
    await f.send("Recovered prompt");
    expect(f.calls.at(-1)?.account).toBe("pool-fixture-token");
  });
  it("preserves the existing Eklas contract before and after switching without inventing visual-edit fields", async () => {
    const f = fixture();
    const fields = { files: [{ name: "prompt.in.txt" }], thread_id: "original-thread", payload: { projectContext: "original-context" } };
    await f.send("Before switch", fields);
    f.select("pool-fixture-token");
    await f.send("After switch", fields);
    const chats = f.calls.filter(call => call.endpoint === "chat");
    expect(chats).toHaveLength(2);
    for (const chat of chats) {
      expect(chat.body).toMatchObject({ ...fields, projectId: "fixture-project", intent: "edit" });
      expect(chat.body).not.toHaveProperty("selected_elements");
      expect(chat.body).not.toHaveProperty("view");
    }
    expect(chats[0]?.account).toBe("main-fixture-token");
    expect(chats[1]?.account).toBe("pool-fixture-token");
    expect(chats[1]?.body["message"]).toBe("After switch");
  });
  it("preserves authentic Visual Edit details after switching with the selected account", async () => {
    const f = fixture();
    f.select("pool-fixture-token");
    const fields = { intent: "visual_edit", view: "preview", thread_id: "actual-thread", selected_elements: [{ selector: "[data-card='pricing']", component_name: "src/routes/pricing.tsx", tag_name: "section", inner_text: "Actual selected card" }], files: [{ name: "prompt.in.txt" }] };
    await f.send("Change the selected card", fields);
    expect(f.calls.at(-1)?.body).toMatchObject({ ...fields, message: "Change the selected card" });
    expect(f.calls.at(-1)?.account).toBe("pool-fixture-token");
    expect(fields.intent).toBe("visual_edit");
  });
  it("keeps pre-switch intent unchanged even when an incoming request says Visual Edit", async () => {
    const f = fixture();
    await f.send("Pre-switch prompt", { intent: "visual_edit" });
    expect(f.calls.at(-1)?.body["intent"]).toBe("edit");
    expect(f.calls.at(-1)?.account).toBe("main-fixture-token");
  });
  it("does not invent selected elements, preview or thread metadata for switched Visual Edit", async () => {
    const f = fixture();
    f.select("pool-fixture-token");
    await f.send("Original Visual Edit request", { intent: "visual_edit" });
    expect(f.calls.at(-1)?.body["intent"]).toBe("visual_edit");
    for (const key of ["selected_elements", "view", "thread_id"]) expect(f.calls.at(-1)?.body).not.toHaveProperty(key);
  });
  it("requires both selected state and a pool token to preserve the Visual Edit intent", async () => {
    for (const state of [{ token: null, selected: true }, { token: "pool-fixture-token", selected: false }]) {
      const f = fixture();
      f.scope["_poolToken"] = state.token;
      f.scope["_poolSelected"] = state.selected;
      await f.send("Incomplete switched state", { intent: "visual_edit" });
      expect(f.calls.at(-1)?.body["intent"]).toBe("edit");
    }
  });
});

describe("Pool bridge updates", () => {
  const bridge = readFileSync("extension/scripts/content/zokys-pool-bridge.js", "utf8");
  it("propagates account email and timestamp-only renewal without changing the token", () => {
    const handlers: ((changes: Record<string, unknown>, area: string) => void)[] = [];
    const events: any[] = [];
    const scope: Record<string, any> = {
      STORAGE_KEY: "token", STORAGE_AT_KEY: "at", STORAGE_EMAIL: "email", FRESHNESS_MS: 55 * 60000,
      log() {}, Date,
      window: { dispatchEvent: (event: unknown) => events.push(event) },
      CustomEvent: function (this: any, _name: string, init: { detail: unknown }) { this.detail = init.detail; },
      chrome: { storage: { local: {
        get: (_keys: unknown, cb: (s: unknown) => void) => cb({ token: "same-fixture-token", at: Date.now(), email: "pool@example.test" }),
        remove() {},
      }, onChanged: { addListener: (fn: typeof handlers[number]) => handlers.push(fn) } } },
    };
    runInNewContext(section(bridge, "  function pushTokenToWindow(", "  /* Listen for FOXGEN_AUTO_SWITCH"), scope);
    for (const handler of handlers) handler({ at: { newValue: Date.now() } }, "local");
    expect(events).toHaveLength(1);
    expect(events[0]?.detail).toMatchObject({ token: "same-fixture-token", email: "pool@example.test", fresh: true });
  });
});

describe("Background prompt dispatch", () => {
  const background = readFileSync("extension/scripts/k9m2vx.js", "utf8");
  async function dispatch(renewed: boolean, handshakeStatus: number, changed = false) {
    const fetch = vi.fn(async (_url: string) => {
      if (changed) state.zokys_pool_access_token = "newer-pool-fixture-token";
      return new Response(JSON.stringify({ ok: true }), { status: handshakeStatus });
    });
    const state = { zokys_pool_access_token: "selected-pool-fixture-token", zokys_pool_token_email: "pool@example.test" };
    const refresh = vi.fn(async () => ({ ok: renewed, selected: true }));
    const response = await new Promise<Record<string, unknown>>(reply => {
      runInNewContext("(function(msg,sendResponse){" + section(background, '  if (msg.type === "FOXGEN_DISPATCH_PROMPT")', '  if (msg.type === "TRIVIS_SWITCH_ACCOUNT"') + "})(msg,reply)", {
        msg: { type: "FOXGEN_DISPATCH_PROMPT", message: "Background fixture prompt", projectId: "fixture-project" }, reply,
        isLicensed: async () => true, LXPoolSession: { refresh }, fetch,
        sameAccountEmail: (a: string, b: string) => a.toLowerCase() === b.toLowerCase(),
        console: { log() {}, warn() {}, error() {} },
        chrome: { storage: { local: { get: async () => ({ ...state }) } } },
      });
    });
    return { fetch, refresh, response };
  }
  it("blocks all dispatch when guarded renewal fails", async () => {
    const f = await dispatch(false, 200);
    expect(f.refresh).toHaveBeenCalledWith(false);
    expect(f.fetch).not.toHaveBeenCalled();
    expect(f.response["ok"]).toBe(false);
  });
  it("does not send chat under a previous session after a rejected handshake", async () => {
    const f = await dispatch(true, 401);
    expect(f.fetch).toHaveBeenCalledTimes(1);
    expect(f.response["ok"]).toBe(false);
  });
  it("does not dispatch after another switch changes the selected account", async () => {
    const f = await dispatch(true, 200, true);
    expect(f.fetch).toHaveBeenCalledTimes(1);
    expect(f.response["ok"]).toBe(false);
  });
  it("sends a confirmed session before the background prompt", async () => {
    const f = await dispatch(true, 200);
    expect(f.fetch.mock.calls.map(call => call[0].split("/").at(-1))).toEqual(["session", "chat"]);
    expect(f.response["ok"]).toBe(true);
  });
});
describe("Selected pool account never falls back to the main token", () => {
  function resolver(state: { pool: string | null; selected: boolean }) {
    const scope: Record<string, any> = {
      _poolToken: state.pool, _poolSelected: state.selected, _userBearer: "main-fixture-bearer",
      extractAuthBearer: () => "main-fixture-bearer", getUserToken: () => "main-fixture-user",
    };
    runInNewContext(section(patch, "  function resolveEklasToken(", "  /* Poll for a token"), scope);
    return scope["resolveEklasToken"] as (i?: unknown, n?: unknown) => string | null;
  }
  it("returns the pool token when one is synced", () => {
    expect(resolver({ pool: "pool-fixture-token", selected: true })()).toBe("pool-fixture-token");
  });
  it("waits instead of using the main token while a selected pool token is unsynced", () => {
    expect(resolver({ pool: null, selected: true })()).toBeNull();
  });
  it("uses the signed-in token only when no pool account is selected", () => {
    expect(resolver({ pool: null, selected: false })()).toBe("main-fixture-bearer");
  });
});
