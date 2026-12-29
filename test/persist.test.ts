// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadUiState, persistUiState } from "../src/stores/persist";
import { createUiStore } from "../src/stores/ui";
import { openTab, emptyTabs } from "../src/ui/workspace/tabs-model";

describe("ui persistence", () => {
  test("round-trips tabs, selection and collapse; ignores transient state", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "vaseo-")), "state.json");
    const ui = createUiStore();
    const stop = persistUiState(ui, file, 5);
    ui.actions.selectWorkspace("local", "w1");
    ui.actions.updateTabs("local:w1", (s) => openTab(s, "agentA"));
    ui.actions.toggleCollapsed("local:p1");
    ui.actions.setFocus("main"); // transient
    await Bun.sleep(30);
    stop();
    const loaded = loadUiState(file);
    expect(loaded.selectedWorkspace).toEqual({ local: "w1" });
    expect(loaded.tabs?.["local:w1"]).toEqual({ ...emptyTabs(), tabs: ["agentA"], active: "agentA", mru: ["agentA"] });
    expect(loaded.collapsed).toEqual({ "local:p1": true });
    expect(JSON.parse(readFileSync(file, "utf8")).focus).toBeUndefined();
  });

  test("corrupt or partial files load as empty/filtered", () => {
    const dir = mkdtempSync(join(tmpdir(), "vaseo-"));
    writeFileSync(join(dir, "bad.json"), "{nope");
    expect(loadUiState(join(dir, "bad.json"))).toEqual({ panelOpen: true });
    writeFileSync(join(dir, "partial.json"), JSON.stringify({ tabs: { ok: { tabs: [], active: null, mru: [] }, bad: { tabs: 3 } } }));
    expect(Object.keys(loadUiState(join(dir, "partial.json")).tabs!)).toEqual(["ok"]);
    expect(loadUiState(join(dir, "missing.json"))).toEqual({ panelOpen: true });
    // Written before workspaces remembered their agent, and with junk in it.
    const memory = (agent?: unknown) => {
      writeFileSync(join(dir, "memory.json"), JSON.stringify({ workspaceMemory: { into: { h: "/x" }, agent } }));
      return loadUiState(join(dir, "memory.json")).workspaceMemory!;
    };
    expect(memory()).toEqual({ into: { h: "/x" }, workIn: {}, agent: {} });
    expect(memory({ "h:w": { provider: "pi", model: "m", thinking: "high", x: 1 }, a: { model: "m" }, b: 3, c: null }).agent).toEqual({ "h:w": { provider: "pi", model: "m", thinking: "high" } });
  });
});
