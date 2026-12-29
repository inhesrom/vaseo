// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testRender } from "@opentui/react/test-utils";
import { DEFAULT_SETTINGS } from "../src/config/settings";
import { installDispatcher } from "../src/keyboard/dispatch";
import { AppContext } from "../src/stores/context";
import { loadUiState, persistUiState } from "../src/stores/persist";
import { createSessionStore } from "../src/stores/session";
import { createSettingsStore } from "../src/stores/settings";
import { createUiStore } from "../src/stores/ui";
import { App } from "../src/ui/App";
import { SLASH_COMMANDS, parseSlash, visibleSlash } from "../src/ui/agent/slash";
import { buildSidebarRows } from "../src/ui/sidebar/model";
import { menuItems } from "../src/ui/sidebar/menu-model";
import { hideWorkspace, setFavourite } from "../src/ui/sidebar/workspace-actions";
import { sendSideChat } from "../src/ui/btw/side-chat";

const ws = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, projectId: "p", projectDisplayName: "proj", name: id, title: id, status: "done", workspaceKind: "local_checkout",
     workspaceDirectory: `/r/${id}`, createdAt: "2026-01-01T00:00:00Z", activityAt: null, statusEnteredAt: null, pinnedAt: null, archivingAt: null, ...extra }) as any;

describe("slash commands with arguments", () => {
  const ctx = { ui: createUiStore(), store: createSessionStore(), runtimes: {} as never };
  test("a name takes the rest of the line as its arguments, by exact name or unique prefix", () => {
    expect(parseSlash("/btw why is auth slow?", SLASH_COMMANDS)).toMatchObject({ command: { name: "btw" }, args: "why is auth slow?" });
    expect(parseSlash("/bt why now?", SLASH_COMMANDS)?.args).toBe("why now?");
    expect(parseSlash("/fork", SLASH_COMMANDS)).toMatchObject({ command: { name: "fork" }, args: "" });
    expect(parseSlash("/nope hi", SLASH_COMMANDS)).toBeNull();
    expect(parseSlash("/m hi", SLASH_COMMANDS)).toBeNull(); // ambiguous: model or mode
    expect(parseSlash("hello /btw", SLASH_COMMANDS)).toBeNull();
  });

  test("/btw only applies with an agent open", () => {
    expect(visibleSlash(ctx as never).some((c) => c.name === "btw")).toBe(false); // needs an agent
  });
});

describe("favourite", () => {
  test("is the daemon pin: the row updates at once, is put back when the daemon refuses, sorted first", async () => {
    const store = createSessionStore();
    store.actions.addHost({ id: "h", label: "h", url: "ws://x/ws" });
    store.actions.setWorkspaces("h", [ws("a", { activityAt: "2026-02-01T00:00:00Z" }), ws("b", { activityAt: "2026-03-01T00:00:00Z" })]);
    const ui = createUiStore();
    const calls: [string, boolean][] = [];
    let refuse = false;
    const runtimes = { get: () => ({ setPinned: async (id: string, p: boolean) => { if (refuse) throw new Error("daemon said no"); calls.push([id, p]); } }) } as never;
    const ctx = { ui, store, runtimes, hostId: "h" };
    const order = () => buildSidebarRows({ hosts: [{ hostId: "h", label: "h", projects: {}, workspaces: store.getState().hosts.h!.workspaces, agents: {} }], collapsed: {} })
      .filter((r) => r.kind === "workspace").map((r) => (r as any).workspaceId);
    expect(order()).toEqual(["b", "a"]);
    setFavourite(ctx, "a");
    await Bun.sleep(5);
    expect(calls).toEqual([["a", true]]);
    expect(order()).toEqual(["a", "b"]); // pinned first
    setFavourite(ctx, "a");
    await Bun.sleep(5);
    expect(calls.at(-1)).toEqual(["a", false]);
    refuse = true;
    setFavourite(ctx, "a");
    expect(store.getState().hosts.h!.workspaces.a!.pinnedAt).not.toBeNull(); // optimistic
    await Bun.sleep(5);
    expect(store.getState().hosts.h!.workspaces.a!.pinnedAt).toBeNull(); // rolled back
  });
});

describe("hidden workspaces", () => {
  const input = (hidden: Record<string, true>, show = false) => ({
    hosts: [{ hostId: "h", label: "h", projects: { p: { projectId: "p", projectDisplayName: "proj" } as any, q: { projectId: "q", projectDisplayName: "only-hidden" } as any },
    workspaces: { a: ws("a"), b: ws("b"), c: ws("c", { projectId: "q" }) }, agents: {} as any }], collapsed: {} as any, hidden, showHiddenWorkspaces: show,
  });

  test("hiding takes the workspace out; the project stays with its count; showing lists it dimmed", () => {
    const hidden = { "h:a": true as const, "h:c": true as const };
    const rows = buildSidebarRows(input(hidden));
    expect(rows.filter((r) => r.kind === "workspace").map((r: any) => r.workspaceId)).toEqual(["b"]);
    const p = rows.find((r) => r.kind === "project" && r.projects[0]!.projectId === "p") as any;
    expect(p).toMatchObject({ workspaceCount: 1, hiddenCount: 1 });
    expect(rows.find((r) => r.kind === "project" && r.projects[0]!.projectId === "q")).toMatchObject({ workspaceCount: 0, hiddenCount: 1 });
    const shown = buildSidebarRows(input(hidden, true));
    // Projects with no activity sort alphabetically after the busy ones ("only-hidden" < "proj").
    expect(shown.filter((r) => r.kind === "workspace").map((r: any) => [r.workspaceId, r.hidden])).toEqual([["c", true], ["a", true], ["b", false]]);
  });

  test("hiding the workspace on screen moves the main pane to the next visible one", () => {
    const store = createSessionStore();
    store.actions.addHost({ id: "h", label: "h", url: "ws://x/ws" });
    store.actions.setWorkspaces("h", [ws("a"), ws("b")]);
    const ui = createUiStore();
    ui.actions.selectWorkspace("h", "a");
    const ctx = { ui, store, runtimes: { get: () => ({}) } as never, hostId: "h" };
    hideWorkspace(ctx, "a");
    expect(ui.getState().hiddenWorkspaces).toEqual({ "h:a": true });
    expect(ui.getState().selectedWorkspace.h).toBe("b");
    ui.actions.selectWorkspace("h", "b");
    hideWorkspace(ctx, "b"); // last one: nothing left to show
    expect(ui.getState().selectedWorkspace.h).toBeUndefined();
  });

  test("archiving a workspace forgets that it was hidden; a hidden row can be unhidden from its menu", () => {
    const store = createSessionStore();
    store.actions.addHost({ id: "h", label: "h", url: "ws://x/ws" });
    store.actions.setWorkspaces("h", [ws("a")]);
    const ui = createUiStore();
    ui.actions.hideWorkspace("h", "a");
    const menu = menuItems({ projects: {}, workspaces: { a: ws("a") }, agents: {}, collapsed: {}, hidden: { "h:a": true } }, "h", { kind: "workspace", workspaceId: "a" });
    expect(menu.map((i) => i.id)).toContain("unhide");
    expect(menu.map((i) => i.id)).not.toContain("hide");
    ui.actions.forgetWorkspace("h", "a");
    expect(ui.getState().hiddenWorkspaces).toEqual({});
    ui.actions.showWorkspace("h:a"); // already gone: no-op, no throw
    expect(ui.getState().hiddenWorkspaces).toEqual({});
  });

  test("hides are saved and survive a restart; junk is dropped", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "vaseo-")), "state.json");
    const ui = createUiStore();
    const stop = persistUiState(ui, file, 5);
    ui.actions.hideWorkspace("h", "a");
    ui.actions.toggleHiddenWorkspaces();
    await Bun.sleep(30);
    stop();
    expect(loadUiState(file)).toMatchObject({ hiddenWorkspaces: { "h:a": true }, showHiddenWorkspaces: true });
    await Bun.write(file, JSON.stringify({ hiddenWorkspaces: { "h:a": true, bad: 3 } }));
    expect(loadUiState(file).hiddenWorkspaces).toEqual({ "h:a": true });
  });

  test("f and x in the sidebar favourite and hide the row under the cursor", async () => {
    const origError = console.error;
    console.error = () => {};
    try {
      const store = createSessionStore();
      store.actions.addHost({ id: "h", label: "h", url: "ws://x/ws" });
      store.actions.setActiveHost("h");
      store.actions.setProjects("h", [{ projectId: "p", projectDisplayName: "proj" } as never]);
      store.actions.setWorkspaces("h", [ws("w1", { activityAt: "2026-03-01T00:00:00Z" }), ws("w2")]);
      const ui = createUiStore();
      const pinned: boolean[] = [];
      const runtimes = { get: () => ({ setPinned: async (_id: string, p: boolean) => void pinned.push(p) }) } as never;
      const settings = createSettingsStore(DEFAULT_SETTINGS, [], { persist: false });
      installDispatcher({ ui, store, runtimes, settings, quit: () => {} });
      const t = await testRender(<AppContext.Provider value={{ ui, store, runtimes, settings }}><App /></AppContext.Provider>, { width: 100, height: 28 });
      await t.renderOnce();
      expect(t.captureCharFrame()).toContain("w1");
      t.mockInput.pressKey("f"); // cursor starts on the first workspace row
      await Bun.sleep(10);
      await t.renderOnce();
      expect(pinned).toEqual([true]);
      expect(t.captureCharFrame()).toContain("★ w1");
      t.mockInput.pressKey("x");
      await Bun.sleep(10);
      await t.renderOnce();
      expect(ui.getState().hiddenWorkspaces).toEqual({ "h:w1": true });
      expect(t.captureCharFrame()).not.toContain("w1");
      expect(t.captureCharFrame()).toContain("+1h"); // the project still says one is hidden
      t.renderer.destroy();
    } finally {
      console.error = origError;
    }
  });
});

describe("unhide and read marks", () => {
  async function mounted() {
    const store = createSessionStore();
    store.actions.addHost({ id: "h", label: "h", url: "ws://x/ws" });
    store.actions.setActiveHost("h");
    store.actions.setProjects("h", [{ projectId: "p", projectDisplayName: "proj" } as never]);
    store.actions.setWorkspaces("h", [ws("w1", { activityAt: "2026-03-01T00:00:00Z", status: "attention" }), ws("w2")]);
    const ui = createUiStore();
    const marks: [string, boolean][] = [];
    const runtimes = { get: () => ({ setRead: async (id: string, read: boolean) => {
      if (id === "w2") throw new Error("Workspace has no read agent to mark unread: w2");
      marks.push([id, read]);
      store.actions.upsertWorkspace("h", { ...store.getState().hosts.h!.workspaces[id]!, status: read ? "done" : "attention" });
    } }) } as never;
    const settings = createSettingsStore(DEFAULT_SETTINGS, [], { persist: false });
    installDispatcher({ ui, store, runtimes, settings, quit: () => {} });
    const t = await testRender(<AppContext.Provider value={{ ui, store, runtimes, settings }}><App /></AppContext.Provider>, { width: 120, height: 28 });
    const settle = async () => {
      await Bun.sleep(15);
      await t.renderOnce();
    };
    await settle();
    const press = async (key: string) => {
      t.mockInput.pressKey(key);
      await settle();
    };
    return { t, ui, marks, press, frame: () => t.captureCharFrame() };
  }

  test("U lists hidden workspaces and u puts the one under the cursor back", async () => {
    const { t, ui, press, frame } = await mounted();
    try {
      expect(frame()).not.toContain("U show hidden");
      await press("x");
      expect(ui.getState().hiddenWorkspaces).toEqual({ "h:w1": true });
      expect(frame()).toContain("U show hidden");
      await press("u"); // on w2, which is not hidden
      expect(ui.getState().hiddenWorkspaces).toEqual({ "h:w1": true });
      await press("U");
      expect(frame()).toContain("U unlist hidden");
      ui.actions.setCursor("h:ws:w1");
      await press("j"); // leaves the row and comes back, as a user would
      await press("k");
      expect(frame()).toContain("u unhide");
      await press("u");
      expect(ui.getState().hiddenWorkspaces).toEqual({});
      expect(frame()).toContain("x hide");
    } finally {
      t.renderer.destroy();
    }
  });

  test("the menu's own keys work while it is open", async () => {
    const { t, ui, press } = await mounted();
    try {
      ui.actions.hideWorkspace("h", "w1");
      ui.actions.toggleHiddenWorkspaces();
      ui.actions.setCursor("h:ws:w1");
      await press("m");
      expect(ui.getState().modal?.kind).toBe("sidebarMenu");
      await press("u");
      expect(ui.getState().modal).toBeNull();
      expect(ui.getState().hiddenWorkspaces).toEqual({});
    } finally {
      t.renderer.destroy();
    }
  });

  test("r marks a workspace read, R unread; a refusal is explained", async () => {
    const { t, ui, marks, press, frame } = await mounted();
    try {
      expect(frame()).toContain("r mark read");
      await press("r");
      expect(marks).toEqual([["w1", true]]);
      expect(frame()).toContain("R mark unread");
      await press("r"); // already read: the daemon is not asked again
      expect(marks).toHaveLength(1);
      await press("R");
      expect(marks.at(-1)).toEqual(["w1", false]);
      ui.actions.setCursor("h:ws:w2");
      await press("R");
      expect(frame()).toContain("Nothing to mark");
    } finally {
      t.renderer.destroy();
    }
  });
});

describe("/btw", () => {
  function withAgent(extra: { openSideChat?: (id: string, q: string) => Promise<string>; send?: (id: string, t: string) => Promise<void> } = {}) {
    const store = createSessionStore();
    store.actions.addHost({ id: "h", label: "h", url: "ws://x/ws" });
    store.actions.setActiveHost("h");
    store.actions.setWorkspaces("h", [ws("w")]);
    store.actions.setAgents("h", [{ id: "a", status: "idle", cwd: "/r", workspaceId: "w", updatedAt: new Date().toISOString(), provider: "claude", model: "m", title: "A" } as never]);
    const ui = createUiStore();
    ui.actions.selectWorkspace("h", "w");
    ui.actions.updateTabs("h:w", (s) => ({ ...s, tabs: ["a"], active: "a" }));
    const calls = { open: [] as string[], sent: [] as [string, string][] };
    const runtimes = {
      get: () => ({
        openSideChat: async (_id: string, q: string) => { calls.open.push(q); return extra.openSideChat ? extra.openSideChat(_id, q) : "fork-1"; },
        send: async (id: string, t: string) => { calls.sent.push([id, t]); if (extra.send) await extra.send(id, t); },
      }),
    } as never;
    return { store, ui, runtimes, calls };
  }

  test("/btw <question> opens the side chat and asks there", async () => {
    const s = withAgent();
    const btw = SLASH_COMMANDS.find((c) => c.name === "btw")!;
    expect(btw.when!({ ui: s.ui, store: s.store, runtimes: s.runtimes } as never)).toBe(true);
    await btw.run({ ui: s.ui, store: s.store, runtimes: s.runtimes } as never, "where is auth?");
    expect(s.calls.open).toEqual(["where is auth?"]);
    expect(s.ui.getState().btwOpen).toBe(true);
    expect(s.ui.getState().focus).toBe("btw");
    expect(s.ui.getState().btwSessions["h:a"]).toEqual({ hostId: "h", agentId: "fork-1" });
    expect(s.ui.getState().drafts["h:a"]).toBeUndefined(); // the agent's own conversation is untouched
  });

  test("/btw with no question just opens the pane", async () => {
    const s = withAgent();
    await SLASH_COMMANDS.find((c) => c.name === "btw")!.run({ ui: s.ui, store: s.store, runtimes: s.runtimes } as never, "  ");
    expect(s.calls.open).toEqual([]);
    expect(s.ui.getState().btwOpen).toBe(true);
  });

  test("a follow-up goes to the same fork, not a new one", async () => {
    const s = withAgent();
    await sendSideChat({ ui: s.ui, runtimes: s.runtimes }, { hostId: "h", agentId: "a", text: "first" });
    await sendSideChat({ ui: s.ui, runtimes: s.runtimes }, { hostId: "h", agentId: "a", text: "second" });
    expect(s.calls.open).toEqual(["first"]);
    expect(s.calls.sent).toEqual([["fork-1", "second"]]);
  });
});
