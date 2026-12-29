import { expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { AppRoot, createAppState } from "../src/app-root";
import type { Settings } from "../src/config/settings";
import { fitHints } from "../src/keyboard/hints";
import type { HostRuntime } from "../src/paseo/host-runtime";
import { emptyTimeline, hydrateTimeline } from "../src/paseo/timeline";
import { timelineKey } from "../src/stores/session";

const at = new Date().toISOString();
const agent = (id: string) => ({ id, workspaceId: "w", title: `Agent ${id}`, status: "idle", provider: "claude", createdAt: at, updatedAt: at });

async function mount(agents = [agent("a")], settings: Partial<Settings> = {}, height = 30) {
  const state = createAppState({ settings });
  const { store, ui } = state;
  store.actions.addHost({ id: "h", label: "Host", url: "ws://localhost/ws" });
  store.actions.setProjects("h", [{ projectId: "p", projectDisplayName: "Project" }] as never);
  store.actions.setWorkspaces("h", [{ id: "w", projectId: "p", title: "Workspace" }] as never);
  store.actions.setAgents("h", agents as never);
  store.actions.setTerminals("h", []);
  ui.actions.selectWorkspace("h", "w");
  ui.actions.setFocus("main");
  let made = 0;
  state.runtimes.get = () =>
    ({
      openTimeline: () => () => {}, loadChanges: async () => {}, listDir: async () => {},
      providers: async () => ({ entries: [] }), mentionFiles: async () => [],
      createTerminal: async (workspaceId: string) => {
        const id = `t${++made}`;
        store.actions.addTerminal("h", { id, workspaceId, name: "Terminal" });
        return id;
      },
      attachTerminal: async () => ({ write: () => {}, resize: () => {} }),
    }) as unknown as HostRuntime;
  const t = await testRender(<AppRoot state={state} />, { width: 150, height });
  const settle = async () => {
    await Bun.sleep(25);
    await t.renderOnce();
  };
  await settle();
  const frame = () => t.captureCharFrame();
  const press = async (key: string) => {
    t.mockInput.pressKey(key);
    await settle();
  };
  const clickOn = async (label: string) => {
    const lines = frame().split("\n");
    const y = lines.findIndex((l) => l.includes(label));
    expect([label, y >= 0]).toEqual([label, true]);
    await t.mockMouse.click(lines[y]!.indexOf(label) + 1, y);
    await settle();
  };
  /** The line above the status bar. */
  const bar = () => frame().trimEnd().split("\n").at(-2)!;
  return { state, ui, t, settle, frame, press, clickOn, bar };
}

test("the new tab page lists what can be opened, and its keys and rows work", async () => {
  const { ui, t, frame, press, clickOn } = await mount();
  try {
    await clickOn("+");
    expect(ui.getState().pickerOpen).toBe(true);
    expect(frame()).toMatch(/ n +New agent/);
    expect(frame()).toMatch(/ t +New terminal/);
    expect(frame()).toContain("Open an agent or terminal");
    await press("n");
    expect(ui.getState().modal?.kind).toBe("newAgent");
    ui.actions.closeModal();
    await press("f");
    expect(ui.getState().modal).toEqual({ kind: "jump", only: "files" });
    ui.actions.closeModal();
    await press("t");
    expect(ui.getState().tabs["h:w"]!.active).toBe("term:t1");
    expect(ui.getState().focus).toBe("terminal");
    await clickOn("+");
    await clickOn("New terminal");
    expect(ui.getState().tabs["h:w"]!.active).toBe("term:t2");
    // Elsewhere t is not a shortcut.
    ui.actions.setFocus("main");
    await press("t");
    expect(ui.getState().tabs["h:w"]!.tabs).toEqual(["a", "term:t1", "term:t2"]);
  } finally {
    t.renderer.destroy();
  }
});

test("n starts an agent on the new tab page even while something is searched for", async () => {
  const { ui, t, settle, press } = await mount();
  try {
    ui.actions.setSearch({ query: "x", at: null });
    ui.actions.setPickerOpen(true);
    await settle();
    await press("n");
    expect(ui.getState().modal?.kind).toBe("newAgent");
  } finally {
    t.renderer.destroy();
  }
});

test("an empty workspace, and a short one, still show the keys", async () => {
  for (const height of [30, 12]) {
    const { t, frame } = await mount([], {}, height);
    try {
      expect(frame()).toContain("No agents in this workspace yet");
      expect(frame()).toMatch(/ n +New agent/);
      expect(frame()).toMatch(/ t +New terminal/);
    } finally {
      t.renderer.destroy();
    }
  }
});

test("clicking empty space in a pane focuses it", async () => {
  const { ui, t, settle } = await mount();
  try {
    ui.actions.openPanel("files");
    const focus = () => ui.getState().focus;
    const click = async (x: number, y: number) => {
      await t.mockMouse.click(x, y);
      await settle();
    };
    await settle();
    for (const from of ["panel", "composer", "main"] as const) {
      ui.actions.setFocus(from);
      await settle();
      await click(10, 20);
      expect([from, focus()]).toEqual([from, "sidebar"]);
    }
    await click(145, 20);
    expect(focus()).toBe("panel");
    await click(70, 10);
    expect(focus()).toBe("main");
    await click(5, 1); // the host's name
    expect(focus()).toBe("sidebar");
  } finally {
    t.renderer.destroy();
  }
});

test("the hint line follows the focus, the keys being typed and the user's own keys", async () => {
  const { state, ui, t, settle, press, bar } = await mount([agent("a")], { keymap: { "tab.pick": ["ctrl+t"] } });
  try {
    expect(bar()).toContain("i write");
    expect(bar()).toContain("^T new tab");
    expect(bar()).toContain("? all keys");
    ui.actions.setFocus("composer");
    await settle();
    expect(bar()).toContain("Esc stop writing");
    expect(bar()).not.toContain("? all keys"); // it would type a question mark
    ui.actions.setFocus("sidebar");
    await settle();
    expect(bar()).toContain("n new agent");
    ui.actions.setFocus("main");
    await press("g");
    expect(bar()).toContain("t next");
    t.mockInput.pressEscape();
    await settle();
    state.settings.actions.update({ keyHints: false });
    await settle();
    expect(t.captureCharFrame()).not.toContain("? all keys");
  } finally {
    t.renderer.destroy();
  }
});

test("when space runs out, hints of the pane go before the ones that always apply", () => {
  const hints = { here: [{ key: "a", title: "one" }, { key: "b", title: "two" }], always: [{ key: "?", title: "keys" }] };
  expect(fitHints(hints, 40).map((h) => h.key)).toEqual(["a", "b", "?"]);
  expect(fitHints(hints, 15).map((h) => h.key)).toEqual(["a", "?"]);
  expect(fitHints(hints, 6).map((h) => h.key)).toEqual(["?"]);
  expect(fitHints(hints, 3)).toEqual([]);
});

test("Tab and Shift+Tab go round the panes; while writing, Shift+Tab changes the agent's mode instead", async () => {
  const modes = [{ id: "ask", label: "Ask" }, { id: "plan", label: "Plan" }];
  const { state, ui, t, settle, bar } = await mount([{ ...agent("a"), currentModeId: "ask", availableModes: modes } as never]);
  const set: string[] = [];
  const runtime = state.runtimes.get("h")!;
  state.runtimes.get = () => Object.assign(runtime, { setMode: async (_id: string, mode: string) => void set.push(mode) });
  const tab = async (shift = false) => {
    t.mockInput.pressTab({ shift });
    await settle();
    return ui.getState().focus;
  };
  try {
    ui.actions.openPanel("files");
    ui.actions.setFocus("main");
    await settle();
    expect(bar()).toContain("Tab/⇧Tab panes");
    expect([await tab(), await tab(), await tab()]).toEqual(["panel", "sidebar", "main"]);
    expect([await tab(true), await tab(true), await tab(true)]).toEqual(["sidebar", "panel", "main"]);
    expect(set).toEqual([]);
    ui.actions.setFocus("composer");
    await settle();
    expect(await tab(true)).toBe("composer");
    expect(set).toEqual(["plan"]);
  } finally {
    t.renderer.destroy();
  }
});

test("a running agent can be stopped by key or click, and the screen says so", async () => {
  const { state, ui, t, settle, frame, clickOn, bar } = await mount([{ ...agent("a"), activeTurn: { startedAt: at } } as never, agent("b")]);
  const stopped: string[] = [];
  const runtime = state.runtimes.get("h")!;
  state.runtimes.get = () => Object.assign(runtime, { cancel: async (id: string) => void stopped.push(id) });
  try {
    ui.actions.updateTabs("h:w", (s) => ({ ...s, tabs: ["a"], active: "a" }));
    state.store.actions.updateTimeline(timelineKey("h", "a"), () => hydrateTimeline(emptyTimeline(), { epoch: "E", endCursor: { epoch: "E", seq: 1 }, entries: [] }));
    for (const focus of ["main", "composer"] as const) {
      ui.actions.setFocus(focus);
      await settle();
      expect([focus, bar().includes("^X stop the agent")]).toEqual([focus, true]);
      t.mockInput.pressKey("x", { ctrl: true });
      await settle();
    }
    expect(stopped).toEqual(["a", "a"]);
    expect(frame()).toContain("■ stop ^X");
    await clickOn("■ stop");
    expect(stopped).toEqual(["a", "a", "a"]);
    state.store.actions.setAgents("h", [{ ...agent("a"), activeTurn: null }] as never);
    await settle();
    expect(frame()).not.toContain("■ stop");
    expect(bar()).not.toContain("stop the agent");
  } finally {
    t.renderer.destroy();
  }
});
