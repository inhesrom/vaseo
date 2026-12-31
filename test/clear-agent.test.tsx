import { afterEach, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { AppRoot, createAppState } from "../src/app-root";
import type { HostRuntime } from "../src/paseo/host-runtime";
import { layoutOf } from "../src/stores/ui";
import * as L from "../src/ui/workspace/layout-model";

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((f) => f()));

const at = new Date().toISOString();
const agent = (id: string, extra: object = {}) => ({ id, workspaceId: "w", title: `Agent ${id}`, status: "idle", provider: "codex", createdAt: at, updatedAt: at, ...extra });
const command = (name: string) => ({ name, description: `About ${name}`, argumentHint: "", kind: "command" });
/** What Paseo lists for Codex. */
const CODEX = [command("compact"), command("goal")];

async function mount(opts: { commands?: () => Promise<unknown>; extra?: object; refuse?: string } = {}) {
  const state = createAppState();
  const { store, ui } = state;
  store.actions.addHost({ id: "h", label: "Host", url: "ws://localhost/ws" });
  store.actions.setConnection("h", { status: "connected" });
  store.actions.setWorkspaces("h", [{ id: "w", title: "Workspace" }] as never);
  store.actions.setAgents("h", [agent("z"), agent("a", opts.extra), agent("c")] as never);
  store.actions.setTerminals("h", []);
  ui.actions.selectWorkspace("h", "w");
  ui.actions.updateTabs("h:w", (s) => ({ ...s, tabs: ["z", "a", "c"], active: "a", mru: ["a", "c", "z"] }));
  const calls: string[] = [];
  state.runtimes.get = () =>
    ({
      openTimeline: () => () => {}, loadChanges: async () => {}, listDir: async () => {}, mentionFiles: async () => [],
      agentCommands: opts.commands ?? (async () => CODEX),
      send: async (_: string, text: string) => void calls.push(`send ${text}`),
      startFresh: async (id: string) => {
        if (opts.refuse) throw new Error(opts.refuse);
        calls.push(`fresh ${id}`);
        store.actions.upsertAgent("h", agent("new") as never);
        await Bun.sleep(40); // the bar lists the new agent before the answer is here
        return "new";
      },
      archive: async (id: string) => (calls.push(`archive ${id}`), { archivedAt: at }),
    }) as unknown as HostRuntime;
  const t = await testRender(<AppRoot state={state} />, { width: 130, height: 34 });
  cleanups.push(() => t.renderer.destroy());
  const settle = async (n = 4) => {
    for (let i = 0; i < n; i++) {
      await Bun.sleep(25);
      await t.renderOnce();
    }
  };
  await settle();
  ui.actions.setFocus("composer");
  await settle();
  const type = async (text: string) => {
    await t.mockInput.typeText(text);
    await settle();
  };
  const enter = async () => {
    t.mockInput.pressEnter();
    await settle(6);
  };
  return { ui, store, calls, type, enter, settle, frame: () => t.captureCharFrame(), tabs: () => ui.getState().tabs["h:w"]!, toasts: () => ui.getState().toasts.map((x) => x.text).join("\n") };
}

test("/clear on an agent without one starts a new agent in its tab, and archives the old one", async () => {
  const c = await mount();
  await c.type("/cl");
  expect(c.frame()).toContain("/clear");
  await c.type("ear");
  await c.enter();
  expect(c.calls).toEqual(["fresh a", "archive a"]);
  expect([c.tabs().tabs, c.tabs().active, c.ui.getState().focus]).toEqual([["z", "new", "c"], "new", "composer"]);
  // The next message goes to the new one.
  await c.type("hello");
  expect(c.ui.getState().drafts).toEqual({ "h:new": "hello" });
});

test("an agent with a /clear of its own gets it", async () => {
  const c = await mount({ commands: async () => [...CODEX, command("clear")] });
  await c.type("/clear");
  expect(c.frame()).toContain("About clear");
  expect(c.frame()).not.toContain("Start over with a new agent");
  await c.enter();
  expect(c.calls).toEqual(["send /clear"]);
  expect(c.tabs().tabs).toEqual(["z", "a", "c"]);
});

test("Enter before the agent's commands are known waits, so its own /clear is not missed", async () => {
  let arrive!: (list: unknown) => void;
  const list = new Promise((r) => (arrive = r));
  const c = await mount({ commands: () => list });
  await c.type("/clear");
  await c.enter();
  expect(c.calls).toEqual([]);
  arrive([command("clear")]);
  await c.settle();
  expect(c.calls).toEqual(["send /clear"]);
});

test("a working agent is cleared only after asking", async () => {
  const c = await mount({ extra: { status: "running" } });
  await c.type("/clear");
  await c.enter();
  expect(c.calls).toEqual([]);
  expect(c.ui.getState().modal).toMatchObject({ kind: "confirm", action: "agent.clear" });
  await c.type("y");
  await c.settle();
  expect(c.calls).toEqual(["fresh a", "archive a"]);
  expect(c.tabs().active).toBe("new");
});

test("when no new agent can be made the old one stays", async () => {
  const c = await mount({ refuse: "Codex is not signed in" });
  await c.type("/clear");
  await c.enter();
  expect(c.calls).toEqual([]);
  expect(c.tabs().tabs).toEqual(["z", "a", "c"]);
  expect(c.toasts()).toContain("Codex is not signed in");
});

test("every split that showed the agent shows the new one", async () => {
  const c = await mount();
  c.ui.actions.updateLayout((l) => L.splitLeaf(l, "row"), "h:w");
  await c.settle();
  expect(L.leaves(layoutOf(c.ui.getState(), "h:w").root).filter((x) => x.tabs.tabs.includes("a")).length).toBe(2);
  c.ui.actions.setFocus("composer");
  await c.settle();
  await c.type("/clear");
  await c.enter();
  const leaves = L.leaves(layoutOf(c.ui.getState(), "h:w").root);
  expect(leaves.map((x) => x.tabs.active)).toEqual(["new", "new"]);
  expect(leaves.some((x) => x.tabs.tabs.includes("a"))).toBe(false);
});

test("a subagent is not offered it", async () => {
  const c = await mount({ extra: { labels: { "paseo.parent-agent-id": "z" } } });
  await c.type("/cl");
  expect(c.frame()).not.toContain("Start over with a new agent");
});
