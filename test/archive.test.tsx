import { afterEach, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { AppRoot, createAppState } from "../src/app-root";
import { cleanArchive, expiredAgents, startArchiveCleanup } from "../src/archive-cleanup";
import { sanitizeSettings, type Settings } from "../src/config/settings";
import type { HostRuntime } from "../src/paseo/host-runtime";
import { layoutOf } from "../src/stores/ui";
import { closeTab } from "../src/ui/workspace/close-tab";
import * as L from "../src/ui/workspace/layout-model";

const at = new Date().toISOString();
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const agent = (id: string, extra: object = {}) => ({ id, workspaceId: "w", title: `Agent ${id}`, status: "idle", provider: "claude", createdAt: at, updatedAt: at, ...extra });
const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((f) => f()));

function setup(settings: Partial<Settings> = {}, history: object[] = []) {
  const state = createAppState({ settings });
  const { store, ui } = state;
  store.actions.addHost({ id: "h", label: "Host", url: "ws://localhost/ws" });
  store.actions.setProjects("h", [{ projectId: "p", projectDisplayName: "Project" }] as never);
  store.actions.setWorkspaces("h", [{ id: "w", projectId: "p", title: "Workspace" }] as never);
  store.actions.setAgents("h", [agent("a"), agent("b", { status: "running" }), agent("sub", { labels: { "paseo.parent-agent-id": "a" } })] as never);
  store.actions.setTerminals("h", []);
  ui.actions.selectWorkspace("h", "w");
  ui.actions.setFocus("main");
  const archived: string[] = [];
  const deleted: string[] = [];
  const host = { refuse: "" };
  const runtime = {
    openTimeline: () => () => {}, loadChanges: async () => {}, listDir: async () => {},
    providers: async () => ({ entries: [] }), mentionFiles: async () => [],
    readFile: async () => ({ kind: "text", text: "x", size: 1, truncated: false }),
    archive: async (id: string) => {
      await Bun.sleep(5);
      if (host.refuse) throw new Error(host.refuse);
      archived.push(id);
      return { archivedAt: at };
    },
    listAgentsForDeletion: async () => ({ agents: history.filter((x) => !deleted.includes((x as { id: string }).id)), serverId: "srv" }),
    delete: async (id: string) => void deleted.push(id),
  };
  state.runtimes.get = () => runtime as unknown as HostRuntime;
  return { state, store, ui, archived, deleted, host };
}

async function mount() {
  const s = setup();
  const t = await testRender(<AppRoot state={s.state} />, { width: 150, height: 30 });
  cleanups.push(() => t.renderer.destroy());
  const settle = async () => {
    await Bun.sleep(30);
    await t.renderOnce();
  };
  await settle();
  const press = async (...keys: string[]) => {
    for (const k of keys) {
      if (k === "Enter") t.mockInput.pressEnter();
      else if (k === "Esc") t.mockInput.pressEscape();
      else t.mockInput.pressKey(k);
      await settle();
    }
  };
  const activate = async (id: string) => {
    s.ui.actions.showTab("h:w", id);
    await settle();
  };
  return { ...s, t, settle, press, activate, tabs: () => s.ui.getState().tabs["h:w"]!.tabs };
}

test("x archives an idle agent, which is then nowhere to be opened from", async () => {
  const c = await mount();
  await c.activate("a");
  await c.press("x");
  expect(c.archived).toEqual(["a"]);
  expect(c.tabs()).not.toContain("a");
  expect(c.ui.getState().closedTabs["h:w"] ?? []).toEqual([]);
  await c.press("+");
  expect(c.t.captureCharFrame()).toContain("Agent b");
  expect(c.t.captureCharFrame()).not.toContain("Agent a ");
});

test("a working agent is archived only after asking", async () => {
  const c = await mount();
  await c.activate("b");
  await c.press("x");
  expect(c.ui.getState().modal).toMatchObject({ kind: "confirm", action: "agent.archive" });
  await c.press("Esc");
  expect([c.archived, c.tabs().includes("b")]).toEqual([[], true]);
  await Bun.sleep(120); // not a key held down
  await c.press("x", "Enter");
  expect([c.archived, c.tabs().includes("b")]).toEqual([["b"], false]);
});

test("a subagent's tab, and one of two tabs of an agent, only close", async () => {
  const c = await mount();
  await c.activate("sub");
  await c.press("x");
  expect([c.archived, c.tabs().includes("sub")]).toEqual([[], false]);
  await c.activate("a");
  c.ui.actions.updateLayout((l) => L.splitLeaf(l, "row", "a"));
  await c.settle();
  await c.press("x");
  expect(c.archived).toEqual([]);
  expect(L.leaves(layoutOf(c.ui.getState(), "h:w").root).some((x) => x.tabs.tabs.includes("a"))).toBe(true);
});

test("holding x closes one tab, not all of them", async () => {
  const c = await mount();
  c.store.actions.setAgents("h", ["1", "2", "3"].map((id) => agent(id)) as never);
  await c.settle();
  for (let i = 0; i < 5; i++) c.t.mockInput.pressKey("x");
  await c.settle();
  expect(c.archived).toHaveLength(1);
});

test("a tab is closed in the split it is in, whichever strip was clicked", async () => {
  const c = await mount();
  await c.activate("a");
  c.ui.actions.updateLayout((l) => L.splitLeaf(l, "row", "file:x.ts"));
  await c.settle();
  closeTab(c.state, "h", "w", "a", layoutOf(c.ui.getState(), "h:w").focus);
  await c.settle();
  expect(c.archived).toEqual(["a"]);
});

test("the tab comes back when the host refuses", async () => {
  const c = await mount();
  await c.activate("a");
  c.host.refuse = "no";
  await c.press("x");
  await c.settle();
  expect(c.tabs()).toContain("a");
  expect(c.ui.getState().toasts.some((x) => x.text?.includes("Not archived: no"))).toBe(true);
});

test("only agents archived long enough ago expire", () => {
  const now = Date.now();
  const list = [{ archivedAt: daysAgo(8) }, { archivedAt: daysAgo(6) }, { archivedAt: null }, { archivedAt: "?" }];
  expect(expiredAgents(list, 7, now)).toEqual([list[0]!]);
  expect(expiredAgents(list, 0, now)).toEqual([]);
});

test("the setting is 7 days by default, and an unreadable one keeps everything", () => {
  expect([undefined, 30, 0, -4, "soon", null].map((archiveDays) => sanitizeSettings({ archiveDays }).archiveDays)).toEqual([7, 30, 0, 0, 0, 0]);
});

const HISTORY = [agent("old", { archivedAt: daysAgo(9) }), agent("new", { archivedAt: daysAgo(2) }), agent("live")];

test("nothing is deleted before you agree; then old ones go, and later ones by themselves", async () => {
  const history = [...HISTORY];
  const s = setup({}, history);
  cleanups.push(startArchiveCleanup(s.state, { settle: 10, every: 20 }));
  s.store.actions.setConnection("h", { status: "connected" });
  await Bun.sleep(80);
  expect(s.deleted).toEqual([]);
  expect(s.ui.getState().toasts.filter((x) => /archived over 7 days ago/.test(x.text ?? ""))).toHaveLength(1);
  await cleanArchive(s.state, "h");
  expect(s.deleted).toEqual(["old"]);
  history.push(agent("older", { archivedAt: daysAgo(7.5) }));
  await Bun.sleep(80);
  expect(s.deleted).toEqual(["old", "older"]);
});

test("never means never, and a change of the setting waits until you are done", async () => {
  const s = setup({ archiveDays: 0, archiveCleanup: ["srv"] }, HISTORY);
  cleanups.push(startArchiveCleanup(s.state, { settle: 60, every: 10_000 }));
  s.store.actions.setConnection("h", { status: "connected" });
  await Bun.sleep(120);
  expect(s.deleted).toEqual([]);
  s.state.settings.actions.update({ archiveDays: 1 }); // on the way to 5
  await Bun.sleep(20);
  s.state.settings.actions.update({ archiveDays: 5 });
  await Bun.sleep(120);
  expect(s.deleted).toEqual(["old"]);
});
