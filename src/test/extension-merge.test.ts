import { readFileSync, existsSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, it, expect } from "vitest";

const root = resolve("extension");
const read = (name: string) => readFileSync(resolve(root, name), "utf8");
const baseline = JSON.parse(readFileSync("scripts/extension-baseline.json", "utf8")) as Record<string, string>;
const changed = new Set(["manifest.json", "index.html", "scripts/content/foxgen_prompt_file.js", "scripts/content/zokys-chat-send.js", "scripts/content/zokys-pool-fetch-patch.js", "scripts/content/trivis-vx-bar.js", "scripts/content/trivis-gate.js", "scripts/content/zokys-pool-bridge.js", "scripts/content/zokys-switch-login.js", "scripts/k9m2vx.js"]);
const context: Record<string, any> = {};
runInNewContext(read("scripts/shared/dual-mode-core.js"), context);
const core = context["LXDualMode"];

describe("Stable extension merge", () => {
  it("preserves every original file outside the explicit integration allowlist", () => {
    for (const [name, hash] of Object.entries(baseline)) {
      if (changed.has(name)) continue;
      expect(createHash("sha256").update(readFileSync(resolve(root, name))).digest("hex"), name).toBe(hash);
    }
  });
  it("excludes the problematic pool-service and relay-client overhaul", () => {
    expect(existsSync(resolve(root, "scripts/pool-service.js"))).toBe(false);
    expect(existsSync(resolve(root, "scripts/shared/relay-client.js"))).toBe(false);
    expect(readdirSync(resolve(root, "scripts/shared"))).not.toContain("relay-client.js");
  });
  it("keeps permissions identical to the stable base", () => {
    const manifest = JSON.parse(read("manifest.json"));
    expect(manifest.permissions).toEqual(["storage", "activeTab", "scripting", "tabs", "cookies", "alarms"]);
    expect(manifest.manifest_version).toBe(3);
    for (const group of manifest.content_scripts) {
      for (const file of group.js) expect(existsSync(resolve(root, file)), file).toBe(true);
    }
  });
  it("reports exhausted rolling switch quota with each reset time", () => {
    const q = core.normalizeQuota({ ok: true, valid: true, daily_switch_limit: 2, remaining_switches: 0, next_switch_available_at: "2026-12-05T05:05:00Z" });
    expect(q.limit).toBe(2);
    expect(q.remaining).toBe(0);
    expect(q.nextResetAt).toBe(Date.parse("2026-12-05T05:05:00Z"));
    const r = core.normalizeQuota({ limit: 2, remaining: 0, active_switches: [{ used_at: "2026-12-04T06:00:00Z" }, { used_at: "2026-12-04T05:00:00Z" }] });
    expect(r.resets).toEqual([Date.parse("2026-12-05T05:05:00Z"), Date.parse("2026-12-05T06:05:00Z")]);
  });
  it("ships no hardcoded pool password in any extension script", () => {
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(resolve(dir, e.name)) : [resolve(dir, e.name)]);
    for (const file of walk(root).filter(f => /\.(js|json|html)$/.test(f))) {
      expect(readFileSync(file, "utf8"), file).not.toContain("Abdulmani15");
    }
  });
  it("defaults to Build mode so prompts route through Eklas unless Chat is chosen", () => {
    expect(core.DEFAULT_MODE).toBe("build");
    expect(core.normalizeMode(undefined)).toBe("build");
    expect(core.normalizeMode("anything")).toBe("build");
    expect(core.normalizeMode("chat")).toBe("chat");
  });
  it("uses buildit as the one-click build command", () => {
    expect(core.BUILD_COMMAND).toBe("buildit");
  });
  it("uses a single dot for file companion messages", () => {
    expect(core.FILE_PLACEHOLDER).toBe(".");
    expect(core.isFilePlaceholder(" . ")).toBe(true);
    expect(core.isFilePlaceholder("Please implement this.")).toBe(false);
    for (const [file, variable] of [["foxgen_prompt_file.js", "PLACEHOLDER"], ["zokys-chat-send.js", "SHORT"]]) {
      if (!file || !variable) throw new Error("Missing fixture");
      const declaration = read("scripts/content/" + file).match(new RegExp("(?:const|var) " + variable + " = ([^;]+);"))?.[1];
      if (!declaration) throw new Error("Missing placeholder declaration");
      expect(runInNewContext(declaration)).toBe(".");
    }
  });
  it("switches Chat envelopes without changing the prompt or unrelated fields", () => {
    const body = { mode: "build", payload: { messageMode: "default", message: "Keep my original prompt." }, projectId: "original-project" };
    expect(JSON.parse(core.withNativeChatMode(JSON.stringify(body)))).toEqual({ mode: "chat", payload: { messageMode: "chat", message: "Keep my original prompt." }, projectId: "original-project" });
  });
  it("does not mistake a Build app command for the mode switch", () => {
    expect(core.nativeModeFromLabel("Build app")).toBe("");
    expect(core.nativeModeFromLabel("Chat Free")).toBe("chat");
  });
  it("recognizes the dot on an unlisted chat endpoint without treating punctuation as a prompt", () => {
    const code = read("scripts/content/zokys-pool-fetch-patch.js");
    const start = code.indexOf("  function carriesPromptWrapper(");
    const end = code.indexOf("  function syntheticError(", start);
    const local: Record<string, any> = { parseText: JSON.parse, extractMessage: (body: { message?: string }) => body.message };
    runInNewContext(code.slice(start, end), local);
    const url = "https://api.lovable.dev/projects/2a9bb4a3-9c04-417d-9083-03ad487bd1d7/unknown-send";
    expect(local["carriesPromptWrapper"](url, JSON.stringify({ message: "." }))).toBe(true);
    expect(local["carriesPromptWrapper"](url, JSON.stringify({ message: "Ordinary punctuation.", version: "1.0" }))).toBe(false);
  });
});