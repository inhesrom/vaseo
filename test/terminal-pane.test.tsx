// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { createAppState, AppRoot } from "../src/app-root";
import { sanitizeSettings } from "../src/config/settings";
import type { HostRuntime } from "../src/paseo/host-runtime";
import { findTheme } from "../src/theme/themes";
import { splitLeaf } from "../src/ui/workspace/layout-model";

const agent = (id: string, minutes: number, extra: object = {}) => ({ id, workspaceId: "w", title: `Agent ${id}`, status: "idle", provider: "claude", createdAt: new Date(minutes * 60_000).toISOString(), updatedAt: new Date(minutes * 60_000).toISOString(), ...extra });
function setup() {
  const state = createAppState({ settings: sanitizeSettings({ terminalShell: " bash ", transparent: false }) });
  const { store, ui } = state;
  store.actions.addHost({ id: "h", label: "Host", url: "ws://localhost/ws" });
  store.actions.setWorkspaces("h", [{ id: "w", title: "Workspace" }] as never);
  store.actions.setAgents("h", [agent("b", 2), agent("a", 1)] as never);
  ui.actions.selectWorkspace("h", "w");
  ui.actions.setFocus("main");
  const log = { attached: [] as { id: string; signal: AbortSignal }[], created: [] as (string | undefined)[], input: [] as string[], sizes: [] as [number, string][] };
  state.runtimes.get = () =>
    ({
      openTimeline: () => () => {},
      createTerminal: async (workspaceId: string, command?: string) => {
        log.created.push(command);
        store.actions.addTerminal("h", { id: "new", workspaceId, name: "Terminal" });
        return "new";
      },
      attachTerminal: async (id: string, _size: unknown, write: (e: unknown) => void, _end: unknown, signal: AbortSignal) => {
        log.attached.push({ id, signal });
        write({ type: "output", data: new TextEncoder().encode(`screen of ${id}`) });
        return { write: (text: string) => log.input.push(text), resize: (cols: number, _rows: number, intent = "update") => log.sizes.push([cols, intent]) };
      },
    }) as unknown as HostRuntime;
  return { state, log, tabs: () => ui.getState().tabs["h:w"] };
}

test("a workspace opens with every agent and terminal Paseo has open, and follows changes", async () => {
  const { state, tabs } = setup();
  const { store, ui } = state;
  store.actions.setAgents("h", [agent("b", 2), agent("a", 1), agent("gone", 0, { archivedAt: "2026-01-01" }), agent("child", 3, { labels: { "paseo.parent-agent-id": "a" } }), agent("quiet", 4, { background: true }), agent("other", 5, { workspaceId: "w2" })] as never);
  store.actions.setTerminals("h", [{ id: "t1", workspaceId: "w", name: "Terminal", title: "Unit testing" }, { id: "script", workspaceId: "w", name: "dev", isScript: true }, { id: "t2", workspaceId: "w2", name: "Terminal" }]);
  const t = await testRender(<AppRoot state={state} />, { width: 130, height: 20 });
  const settle = async () => {
    await Bun.sleep(25);
    await t.renderOnce();
  };
  try {
    await settle();
    expect(tabs()).toMatchObject({ tabs: ["a", "b", "term:t1"], active: "b" });
    for (const label of ["Agent a", "Agent b", "Unit testing"]) expect(t.captureCharFrame()).toContain(label);
    // Started elsewhere: it appears without taking over.
    store.actions.setTerminals("h", [{ id: "t1", workspaceId: "w", name: "Terminal" }, { id: "t9", workspaceId: "w", name: "Terminal" }]);
    await settle();
    expect(tabs()).toMatchObject({ tabs: ["a", "b", "term:t1", "term:t9"], active: "b" });
    // Closing a tab here keeps it closed, and touches nothing on the daemon.
    ui.actions.closeTab("h:w", "a");
    store.actions.upsertAgent("h", agent("a", 1, { title: "Renamed" }) as never);
    await settle();
    expect(tabs()!.tabs).toEqual(["b", "term:t1", "term:t9"]);
    ui.actions.reopenTabs("h:w");
    // Ended elsewhere: its tab goes.
    store.actions.setTerminals("h", [{ id: "t9", workspaceId: "w", name: "Terminal" }]);
    await settle();
    expect(tabs()!.tabs).toEqual(["b", "term:t9", "a"]);
  } finally {
    t.renderer.destroy();
  }
});

test("F2 starts a terminal, keys go to it, and Ctrl+\\ Ctrl+N or F2 gives the keyboard back", async () => {
  const { state, log, tabs } = setup();
  let quits = 0;
  const t = await testRender(<AppRoot state={state} onQuit={() => quits++} />, { width: 100, height: 20, exitOnCtrlC: false });
  const settle = async () => {
    await Bun.sleep(25);
    await t.renderOnce();
  };
  const focus = () => state.ui.getState().focus;
  try {
    await settle();
    t.mockInput.pressKey("F2");
    await settle();
    await settle();
    expect(log.created).toEqual(["bash"]);
    expect(tabs()!.active).toBe("term:new");
    expect(t.captureCharFrame()).toContain("screen of new");
    expect(log.sizes.some(([, intent]) => intent === "claim")).toBe(true);
    t.mockInput.pressKey("q");
    t.mockInput.pressCtrlC();
    expect(log.input.join("")).toBe("q\x03");
    expect(quits).toBe(0);
    t.mockInput.pressKey("\\", { ctrl: true });
    t.mockInput.pressKey("n", { ctrl: true });
    expect(focus()).toBe("main");
    expect(log.input.join("")).toBe("q\x03");
    t.mockInput.pressKey("i");
    await settle();
    expect(focus()).toBe("terminal");
    expect(log.input.join("")).toBe("q\x03");
    t.mockInput.pressKey("F2");
    await settle();
    expect([tabs()!.active, focus(), log.attached[0]!.signal.aborted]).toEqual(["b", "main", true]);
    t.mockInput.pressKey("F2");
    await settle();
    expect([tabs()!.active, focus(), log.created.length]).toEqual(["term:new", "terminal", 1]);
  } finally {
    t.renderer.destroy();
  }
});

test("a terminal has the colours of the theme, and follows it", async () => {
  const { state } = setup();
  state.store.actions.setTerminals("h", [{ id: "t", workspaceId: "w", name: "Terminal" }]);
  const short = { ...findTheme("nord"), name: "short", bg: "#123", dim: "#112233", text: "#abcdefff" };
  state.settings.actions.setCustomThemes([short]);
  const t = await testRender(<AppRoot state={state} />, { width: 100, height: 20 });
  const cell = async () => {
    await Bun.sleep(25);
    await t.renderOnce();
    await Bun.sleep(25);
    await t.renderOnce();
    const span = t.captureSpans().lines.flatMap((l) => l.spans).find((s) => s.text.includes("screen of t"))!;
    return [span.fg, span.bg].map((c) => `#${c.toInts().slice(0, 3).map((n) => n.toString(16).padStart(2, "0")).join("")}`);
  };
  try {
    state.ui.actions.showTab("h:w", "term:t");
    for (const name of ["catppuccin-mocha", "github-light"]) {
      state.settings.actions.update({ theme: name });
      const theme = findTheme(name);
      expect(await cell()).toEqual([theme.text, theme.bg]);
    }
    state.settings.actions.update({ theme: "short" });
    expect(await cell()).toEqual(["#abcdef", "#112233"]);
    // In a split without the focus it is dimmed with the rest.
    state.settings.actions.update({ theme: "nord" });
    state.ui.actions.updateLayout((l) => splitLeaf(l, "row", null), "h:w");
    expect(await cell()).toEqual([findTheme("nord").text, findTheme("nord").dim]);
    // Nothing is painted where the terminal vaseo runs in should show through.
    state.settings.actions.update({ theme: "nord", transparent: true });
    await cell();
    expect(t.captureSpans().lines.flatMap((l) => l.spans).find((s) => s.text.includes("screen of t"))!.bg.intent).toBe("default");
  } finally {
    t.renderer.destroy();
  }
});

test.each(["left", "right"] as const)("mouse dividers resize the panes with the explorer on the %s", async (panelSide) => {
  const { state } = setup();
  state.settings.actions.update({ panelSide });
  state.ui.actions.openPanel("files");
  state.runtimes.get = () => ({ loadChanges: async () => {}, listDir: async () => {}, openTimeline: () => () => {} }) as unknown as HostRuntime;
  const t = await testRender(<AppRoot state={state} />, { width: 200, height: 20 });
  const settle = async () => {
    await Bun.sleep(25);
    await t.renderOnce();
  };
  const x = (name: string) => t.renderer.root.findDescendantById(`resize-${name}`)!.x;
  const drag = async (name: string, to: number) => {
    await t.mockMouse.drag(x(name), 5, to, 5);
    await settle();
  };
  try {
    await settle();
    expect(x("sidebar")).toBe(38);
    await drag("sidebar", 1);
    expect(x("sidebar")).toBe(28);
    const before = x("explorer");
    const grow = panelSide === "left" ? 1 : -1;
    await drag("explorer", before + grow * 10);
    expect(x("explorer")).toBe(before + grow * 10);
  } finally {
    t.renderer.destroy();
  }
});
