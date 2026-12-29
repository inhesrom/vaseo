// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { afterEach, describe, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { AppRoot, createAppState } from "../src/app-root";
import { DEFAULT_SETTINGS } from "../src/config/settings";
import { dispatchGlobal, installDispatcher } from "../src/keyboard/dispatch";
import { AppContext } from "../src/stores/context";
import { createSessionStore } from "../src/stores/session";
import { createSettingsStore } from "../src/stores/settings";
import { createUiStore } from "../src/stores/ui";
import { BtwPane } from "../src/ui/btw/BtwPane";

const ws = (id: string) => ({ id, projectId: "p", title: id, name: id, status: "done", workspaceDirectory: `/r/${id}`, createdAt: "2026-01-01T00:00:00Z" }) as never;

function setup(session?: { hostId: string; agentId: string }) {
  const store = createSessionStore();
  store.actions.addHost({ id: "h", label: "h", url: "ws://x/ws" });
  store.actions.setActiveHost("h");
  store.actions.setWorkspaces("h", [ws("w1")]);
  store.actions.setAgents("h", [{ id: "a", status: "idle", cwd: "/r", workspaceId: "w1", updatedAt: new Date().toISOString(), provider: "claude", model: "m", title: "Main agent" } as never]);
  const ui = createUiStore();
  ui.actions.selectWorkspace("h", "w1");
  ui.actions.updateTabs("h:w1", (s) => ({ ...s, tabs: ["a"], active: "a" }));
  ui.actions.openBtw();
  if (session) ui.actions.setBtwSession("h:a", session);
  const calls = { open: [] as string[], sent: [] as [string, string][] };
  const runtimes = {
    get: () => ({
      openSideChat: async (_id: string, q: string) => { calls.open.push(q); return "fork-1"; },
      send: async (id: string, t: string) => void calls.sent.push([id, t]),
      openTimeline: () => () => {},
    }),
  } as never;
  const settings = createSettingsStore(DEFAULT_SETTINGS, [], { persist: false });
  return { store, ui, runtimes, settings, calls };
}

function messages(store: ReturnType<typeof createSessionStore>, key: string, texts: { user?: string[]; answer?: string[] }) {
  store.actions.updateTimeline(key, (t) => ({
    ...t,
    loading: false,
    entries: [
      ...(texts.user ?? []).map((text, i) => ({ key: `u${i}`, item: { type: "user_message", text } as never })),
      ...(texts.answer ?? []).map((text, i) => ({ key: `a${i}`, item: { type: "assistant_message", text } as never })),
    ],
  }));
}

describe("the btw pane", () => {
  test("shows the side conversation and sends a follow-up to the same fork", async () => {
    const origError = console.error;
    console.error = () => {};
    try {
      const s = setup({ hostId: "h", agentId: "fork-1" });
      messages(s.store, "h:fork-1", { user: ["where is auth?"], answer: ["Auth lives in src/auth.ts."] });
      const t = await testRender(
        <AppContext.Provider value={s}><box width={50} height={20}><BtwPane width={50} height={20} /></box></AppContext.Provider>,
        { width: 50, height: 20 },
      );
      await t.renderOnce();
      const frame = t.captureCharFrame();
      expect(frame).toContain("where is auth?");
      expect(frame).toContain("Auth lives in src/auth.ts.");
      for (const ch of "and the tests?") t.mockInput.pressKey(ch);
      await Bun.sleep(20);
      t.mockInput.pressEnter();
      await Bun.sleep(30);
      expect(s.calls.sent).toEqual([["fork-1", "and the tests?"]]);
      expect(s.calls.open).toEqual([]); // a follow-up, not a new fork
      t.renderer.destroy();
    } finally {
      console.error = origError;
    }
  });

  test("the first question creates the side conversation", async () => {
    const origError = console.error;
    console.error = () => {};
    try {
      const s = setup();
      const t = await testRender(
        <AppContext.Provider value={s}><box width={50} height={20}><BtwPane width={50} height={20} /></box></AppContext.Provider>,
        { width: 50, height: 20 },
      );
      await t.renderOnce();
      for (const ch of "why slow?") t.mockInput.pressKey(ch);
      await Bun.sleep(20);
      t.mockInput.pressEnter();
      await Bun.sleep(30);
      expect(s.calls.open).toEqual(["why slow?"]);
      expect(s.ui.getState().btwSessions["h:a"]).toEqual({ hostId: "h", agentId: "fork-1" });
      t.renderer.destroy();
    } finally {
      console.error = origError;
    }
  });

  test("B opens the pane and focuses it; B again closes it", () => {
    const s = setup();
    s.ui.actions.toggleBtw(); // start closed
    installDispatcher({ ...s, quit: () => {} });
    const key = (name: string, mods: Record<string, boolean> = {}) => ({ name, sequence: name, ctrl: false, meta: false, shift: false, ...mods }) as never;
    expect(dispatchGlobal(key("b", { shift: true }))).toBe(true);
    expect(s.ui.getState().btwOpen).toBe(true);
    expect(s.ui.getState().focus).toBe("btw");
    s.ui.actions.setFocus("main");
    expect(dispatchGlobal(key("b", { shift: true }))).toBe(true);
    expect(s.ui.getState().btwOpen).toBe(false);
    expect(s.ui.getState().focus).toBe("main");
  });

  test("Esc in the pane stops typing, without closing it", async () => {
    const origError = console.error;
    console.error = () => {};
    try {
      const s = setup();
      const t = await testRender(
        <AppContext.Provider value={s}><box width={50} height={20}><BtwPane width={50} height={20} /></box></AppContext.Provider>,
        { width: 50, height: 20 },
      );
      await t.renderOnce();
      t.mockInput.pressEscape();
      await Bun.sleep(20);
      expect(s.ui.getState().focus).toBe("btwNormal");
      expect(s.ui.getState().btwOpen).toBe(true);
      t.renderer.destroy();
    } finally {
      console.error = origError;
    }
  });
});

describe("the btw pane beside the conversation", () => {
  let close = () => {};
  afterEach(() => close());

  async function mount(width = 140) {
    const state = createAppState({ settings: {} });
    const { store, ui } = state;
    store.actions.addHost({ id: "h", label: "h", url: "ws://x/ws" });
    store.actions.setWorkspaces("h", [ws("w1")]);
    store.actions.setAgents("h", ["a", "b"].map((id) => ({ id, status: "idle", cwd: "/r", workspaceId: "w1", updatedAt: new Date().toISOString(), provider: "claude", title: `Agent ${id}` })) as never);
    ui.actions.selectWorkspace("h", "w1");
    ui.actions.updateTabs("h:w1", (s) => ({ ...s, tabs: ["a", "b"], active: "a" }));
    messages(store, "h:fork-1", { answer: Array.from({ length: 40 }, (_, i) => `answer ${i}.`) });
    ui.actions.setBtwSession("h:a", { hostId: "h", agentId: "fork-1" });
    ui.actions.setFocus("main");
    const closed: string[] = [];
    state.runtimes.get = () => ({
      openTimeline: () => () => {}, loadChanges: async () => {}, listDir: async () => {}, loadOlder: async () => {},
      archiveAgent: async (id: string) => void closed.push(id),
    }) as never;
    const t = await testRender(<AppRoot state={state} />, { width, height: 30 });
    close = () => t.renderer.destroy();
    const settle = async () => {
      await Bun.sleep(20);
      await t.renderOnce();
    };
    const keys = async (...list: string[]) => {
      for (const k of list) {
        if (k === "Esc") {
          t.mockInput.pressEscape();
          await Bun.sleep(60); // a lone Esc waits to see whether more follows
        } else if (k === "Enter") t.mockInput.pressEnter();
        else if (k === "Tab") t.mockInput.pressTab();
        else if (k.startsWith("^")) t.mockInput.pressKey(k.slice(1), { ctrl: true });
        else t.mockInput.pressKey(k);
      }
      await settle();
    };
    await settle();
    await settle();
    const tabs = () => ui.getState().tabs["h:w1"]!.tabs;
    return { ui, t, keys, settle, tabs, closed, frame: () => t.captureCharFrame() };
  }

  test("Esc stops typing, then x closes it and leaves the agent's tab alone", async () => {
    const { ui, keys, tabs, closed, frame } = await mount();
    await keys("B");
    expect(ui.getState().focus).toBe("btw");
    expect(frame()).toContain("INSERT");
    await keys("x"); // typed, not a command
    expect(ui.getState().btwDrafts["h:a"]).toBe("x");
    await keys("Esc");
    expect(ui.getState()).toMatchObject({ focus: "btwNormal", btwOpen: true });
    expect(frame()).toContain("NORMAL");
    expect(frame()).toContain("x close");
    await keys("x", "x", "x"); // held down
    expect(ui.getState()).toMatchObject({ focus: "main", btwOpen: false, modal: null });
    expect(tabs()).toEqual(["a", "b"]);
    expect(closed).toEqual([]);
  });

  test("i and Enter type again without leaving a letter behind; a second Esc goes back to the agent", async () => {
    const { ui, keys } = await mount();
    await keys("B", "Esc", "i");
    expect(ui.getState().focus).toBe("btw");
    await keys("h", "i");
    expect(ui.getState().btwDrafts["h:a"]).toBe("hi");
    await keys("Esc", "Enter");
    expect(ui.getState().focus).toBe("btw");
    await keys("Esc", "Esc");
    expect(ui.getState()).toMatchObject({ focus: "main", btwOpen: true });
  });

  test("X does not offer to delete the agent from the side chat", async () => {
    const { ui, keys } = await mount();
    await keys("B", "Esc", "X");
    expect(ui.getState().modal).toBeNull();
  });

  test("it scrolls, and is reached with Tab and the window keys", async () => {
    const { ui, keys, frame } = await mount();
    await keys("B", "Esc");
    expect(frame()).toContain("answer 39.");
    await keys("g", "g");
    expect(frame()).toContain("answer 0.");
    await keys("G");
    expect(frame()).toContain("answer 39.");
    await keys("^w", "l");
    expect(ui.getState().focus).toBe("main");
    await keys("^w", "h");
    expect(ui.getState().focus).toBe("btwNormal");
    await keys("^w", "h");
    expect(ui.getState().focus).toBe("sidebar");
    await keys("Tab");
    expect(ui.getState().focus).toBe("btwNormal");
  });

  test("a window too narrow for it never keeps the keys", async () => {
    const { ui, t, keys, settle } = await mount();
    await keys("B");
    t.resize(80, 30);
    await settle();
    await settle();
    expect(ui.getState().focus).toBe("main");
    await keys("B");
    expect(ui.getState().focus).toBe("main");
    expect(ui.getState().toasts.map((x) => x.text).join()).toContain("wider window");
  });
});
