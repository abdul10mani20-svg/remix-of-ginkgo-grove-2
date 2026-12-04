import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";

const worker = readFileSync("extension/scripts/k9m2vx.js", "utf8");
const start = worker.indexOf('  if (msg.action === "FOXGEN_INVITE_SENT"');
const end = worker.indexOf("  /* ── FOXGEN_DISPATCH_PROMPT", start);
if (start < 0 || end < 0) throw new Error("Missing invite handler");
const helpersStart = worker.indexOf("function sameAccountEmail(");
const helpersEnd = worker.indexOf("async function acceptInviteAsPool(", helpersStart);
if (helpersStart < 0 || helpersEnd < 0) throw new Error("Missing account helpers");
const helpers = worker.slice(helpersStart, helpersEnd);

async function accept(responses: { ok: boolean; data: Record<string, unknown> }[], email = "pool@example.com", options: { directOk?: boolean; renewSession?: boolean; selectOther?: boolean; storedEmail?: string } = {}) {
  const sent: Record<string, unknown>[] = [];
  const bodies: Record<string, unknown>[] = [];
  const writes: Record<string, unknown>[] = [];
  const removed: string[] = [];
  const directRequests: { url: string; method: string; headers: Record<string, string> }[] = [];
  const state = { zokys_pool_access_token: "fixture-token", zokys_pool_token_email: options.storedEmail || "pool@example.com" };
  let calls = 0;
  const result = await new Promise<Record<string, unknown>>((resolve) => {
    runInNewContext(helpers + "(function(msg, _sender, sendResponse) {" + worker.slice(start, end) + "})(msg, sender, reply)", {
      msg: { type: "FOXGEN_INVITE_SENT", projectId: "test-project", poolEmail: email },
      sender: { tab: { id: 7 } }, reply: resolve,
      console: { log() {}, warn() {}, error() {} }, AbortController,
      setTimeout: (fn: () => void, delay: number) => { if (delay === 2000) queueMicrotask(fn); return 1; },
      clearTimeout() {},
      chrome: {
        storage: { local: {
          get: async () => ({ ...state }),
          set: async (value: Record<string, unknown>) => { writes.push(value); },
          remove: async (key: string) => { removed.push(key); },
        } },
        tabs: { sendMessage: (_id: number, msg: Record<string, unknown>) => { sent.push(msg); } },
      },
      fetch: async (url: string, request: { body: string; method: string; headers: Record<string, string> }) => {
        if (url.startsWith("https://api.lovable.dev/")) {
          directRequests.push({ url, method: request.method, headers: request.headers });
          if (options.renewSession) state.zokys_pool_access_token = "renewed-fixture-token";
          if (options.selectOther) { state.zokys_pool_access_token = "other-fixture-token"; state.zokys_pool_token_email = "other@example.com"; }
          return { ok: options.directOk === true, status: options.directOk ? 204 : 503 };
        }
        expect(url).toBe("https://shiny-star-dc3a.abdul10mani20.workers.dev/accept");
        bodies.push(JSON.parse(request.body));
        const response = responses[calls++];
        if (!response) throw new Error("Unexpected accept retry");
        return { ok: response.ok, status: response.ok ? 200 : 500, json: async () => response.data };
      },
    });
  });
  return { result, calls, sent, bodies, writes, removed, directRequests };
}

describe("First-switch acceptance", () => {
  it("uses the baseline direct PUT before any Worker fallback", async () => {
    const r = await accept([], "pool@example.com", { directOk: true });
    expect(r.result).toEqual({ ok: true, accepted: true });
    expect(r.calls).toBe(0);
    expect(r.directRequests).toEqual([{ url: "https://api.lovable.dev/projects/test-project/collaborators/accept-invite", method: "PUT", headers: { Authorization: "Bearer fixture-token", "Content-Type": "application/json", Origin: "https://lovable.dev", Referer: "https://lovable.dev/" } }]);
  });
  it("does not complete an older invitation after another account is selected", async () => {
    const r = await accept([], "pool@example.com", { directOk: true, selectOther: true });
    expect(r.result["accepted"]).toBe(false);
    expect(r.writes).toEqual([]);
    expect(r.removed).toEqual([]);
    expect(r.sent).toEqual([]);
  });
  it("still completes when the same account's session is renewed mid-acceptance", async () => {
    const r = await accept([], "pool@example.com", { directOk: true, renewSession: true });
    expect(r.result).toEqual({ ok: true, accepted: true });
    expect(r.sent.map(m => m["type"])).toEqual(["FOXGEN_SWITCH_COMPLETE", "FOXGEN_COLLABORATOR_READY"]);
  });
  it("matches the invited account regardless of email letter case", async () => {
    const r = await accept([], "Pool@Example.com", { directOk: true });
    expect(r.result).toEqual({ ok: true, accepted: true });
    expect(r.directRequests).toHaveLength(1);
  });
  it("accepts ok-only worker success on the first call with the already minted matching token", async () => {
    const r = await accept([{ ok: true, data: { ok: true } }]);
    expect(r.calls).toBe(1);
    expect(r.result).toEqual({ ok: true, accepted: true });
    expect(r.bodies[0]).toEqual({ projectId: "test-project", email: "pool@example.com", poolEmail: "pool@example.com", poolToken: "fixture-token" });
    expect(r.sent.map(m => m["type"])).toEqual(["FOXGEN_SWITCH_COMPLETE", "FOXGEN_COLLABORATOR_READY"]);
    expect(r.writes).toEqual([{ zokys_pool_session_dirty: true }]);
    expect(r.removed).toEqual(["zokys_pending_invite_email"]);
  });
  it("also accepts an explicit accepted reply", async () => {
    const r = await accept([{ ok: true, data: { accepted: true } }]);
    expect(r.result["accepted"]).toBe(true);
    expect(r.calls).toBe(1);
  });
  it("does not override an explicit refusal with ok=true", async () => {
    const response = { ok: true, data: { ok: true, accepted: false } };
    const r = await accept([response, response]);
    expect(r.calls).toBe(2);
    expect(r.result["accepted"]).toBe(false);
    expect(r.sent.map(m => m["type"])).toEqual(["FOXGEN_SWITCH_FAILED"]);
    // Baseline keeps the selected session and only forces a fresh handshake.
    expect(r.writes).toEqual([{ zokys_pool_session_dirty: true }]);
    expect(r.removed).toEqual([]);
  });
  it("does not accept an HTTP error even if its body says ok", async () => {
    const response = { ok: false, data: { ok: true } };
    const r = await accept([response, response]);
    expect(r.result["ok"]).toBe(false);
    expect(r.sent.map(m => m["type"])).toEqual(["FOXGEN_SWITCH_FAILED"]);
  });
  it("never accepts an invitation for another selected account", async () => {
    const r = await accept([{ ok: true, data: { ok: true } }], "other@example.com");
    expect(r.result["accepted"]).toBe(false);
    expect(r.bodies).toEqual([]);
    expect(r.directRequests).toEqual([]);
    expect(r.writes).toEqual([]);
  });
  it("retries an unconfirmed invite once and reports only confirmed success", async () => {
    const r = await accept([{ ok: true, data: { ok: false } }, { ok: true, data: { ok: true, accepted: true } }]);
    expect(r.calls).toBe(2);
    expect(r.result["accepted"]).toBe(true);
  });
});

afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ""; });

describe("Bounded Switching indicator", () => {
  function shield() {
    const bar = readFileSync("extension/scripts/content/trivis-vx-bar.js", "utf8");
    const start = bar.indexOf("  var switchShieldTimer = null;");
    const end = bar.indexOf("  /* ── FOXGEN_COLLABORATOR_ADDED", start);
    if (start < 0 || end < 0) throw new Error("Missing shield functions");
    const set = vi.fn();
    const local: Record<string, any> = { document, window: {}, chrome: { storage: { local: { set } } }, setTimeout, clearTimeout };
    runInNewContext(bar.slice(start, end), local);
    return { show: local["showSwitchShield"] as () => void, hide: local["hideSwitchShield"] as () => void, arm: local["armSwitchShield"] as (ms: number) => void, set };
  }
  it("expires at exactly four seconds without cancelling or changing background state", () => {
    vi.useFakeTimers();
    const s = shield();
    s.show();
    vi.advanceTimersByTime(3999);
    expect(document.getElementById("zokys-switch-shield")).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(document.getElementById("zokys-switch-shield")).toBeNull();
    expect(s.set.mock.calls).toEqual([[{ zokys_switch_shield: false }]]);
  });
  it("keeps the shield up while the switch request is still running", () => {
    vi.useFakeTimers();
    const s = shield();
    (s.show as (msg: string, wait: number) => void)("Switching…", 30000);
    vi.advanceTimersByTime(29999);
    expect(document.getElementById("zokys-switch-shield")).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(document.getElementById("zokys-switch-shield")).toBeNull();
  });
  it("falls back four seconds after a success reply", () => {
    vi.useFakeTimers();
    const s = shield();
    (s.show as (msg: string, wait: number) => void)("Switching…", 30000);
    vi.advanceTimersByTime(10000);
    s.arm(4000);
    vi.advanceTimersByTime(3999);
    expect(document.getElementById("zokys-switch-shield")).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(document.getElementById("zokys-switch-shield")).toBeNull();
  });
  it("does not extend the deadline when shown twice", () => {
    vi.useFakeTimers();
    const s = shield(); s.show(); vi.advanceTimersByTime(3000); s.show();
    vi.advanceTimersByTime(1000);
    expect(document.getElementById("zokys-switch-shield")).toBeNull();
  });
  it("dismisses immediately on completion and clears the old timer", () => {
    vi.useFakeTimers();
    const s = shield(); s.show(); s.hide();
    expect(document.getElementById("zokys-switch-shield")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});