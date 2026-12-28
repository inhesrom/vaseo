import { expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { AppRoot, createAppState } from "../src/app-root";
import { sanitizeSettings } from "../src/config/settings";
import type { HostRuntime } from "../src/paseo/host-runtime";
import { applyStreamEvent, emptyTimeline, hydrateTimeline } from "../src/paseo/timeline";
import { sinceClear } from "../src/ui/agent/blocks";

const user = (text: string) => ({ type: "user_message", text });
const answer = (text: string) => ({ type: "assistant_message", text });

test("only a /clear command clears, and the last one counts", () => {
  const list = (...items: object[]) => items.map((item, i) => ({ key: String(i), item })) as never[];
  const keys = (...items: object[]) => sinceClear(list(...items)).map((e: { key: string }) => e.key);
  expect(keys(user("a"), user("/clear"), user("b"), user(" /clear now"), answer("c"))).toEqual(["4"]);
  expect(keys(user("a"), user("/clear"))).toEqual([]);
  const kept = list(user("run /clear"), user("/clear-cache"), user("/clearing"), answer("/clear"));
  expect(sinceClear(kept)).toBe(kept);
});

test("it is on unless turned off", () => {
  expect(sanitizeSettings({}).clearScreen).toBe(true);
  expect(sanitizeSettings({ clearScreen: false }).clearScreen).toBe(false);
});

test("/clear empties the conversation, later messages show, and the setting brings the rest back", async () => {
  const state = createAppState();
  const { store, ui, settings } = state;
  const at = new Date().toISOString();
  store.actions.addHost({ id: "h", label: "Host", url: "ws://localhost/ws" });
  store.actions.setConnection("h", { status: "connected" });
  store.actions.setWorkspaces("h", [{ id: "w", title: "Workspace" }] as never);
  store.actions.setAgents("h", [{ id: "a", workspaceId: "w", title: "Agent a", status: "idle", provider: "claude", createdAt: at, updatedAt: at }] as never);
  ui.actions.selectWorkspace("h", "w");
  ui.actions.updateTabs("h:w", (s) => ({ ...s, tabs: ["a"], active: "a" }));
  ui.actions.setFocus("main");
  let paged = 0;
  state.runtimes.get = () => ({ openTimeline: () => () => {}, loadChanges: async () => {}, loadOlder: async () => void paged++ }) as unknown as HostRuntime;
  let seq = 10;
  const live = (item: object) =>
    store.actions.updateTimeline("h:a", (t) => applyStreamEvent(t, { event: { type: "timeline", item }, seq: ++seq, epoch: "E" }));
  const load = (...items: object[]) =>
    store.actions.updateTimeline("h:a", () =>
      hydrateTimeline(emptyTimeline(), { epoch: "E", endCursor: { epoch: "E", seq }, startCursor: { epoch: "E", seq: 5 }, hasOlder: true, entries: items.map((item) => ({ item })) } as never));
  load(user("old question"), answer("old answer"));
  const t = await testRender(<AppRoot state={state} />, { width: 110, height: 30 });
  const frame = async () => {
    for (let i = 0; i < 3; i++) {
      await Bun.sleep(15);
      await t.renderOnce();
    }
    return t.captureCharFrame();
  };
  try {
    expect(await frame()).toContain("old question");
    t.mockInput.pressKey("HOME");
    await frame();
    expect(paged).toBe(1);

    live(user("/clear"));
    live(answer("")); // Claude answers /clear with nothing
    let screen = await frame();
    expect(screen).toContain("Conversation cleared");
    for (const gone of ["old question", "old answer", "/clear", "Earlier messages"]) expect(screen).not.toContain(gone);
    t.mockInput.pressKey("HOME");
    await frame();
    expect(paged).toBe(1);

    live(user("new question"));
    screen = await frame();
    expect(screen).toContain("new question");
    expect(screen).not.toContain("old answer");

    settings.actions.update({ clearScreen: false });
    screen = await frame();
    for (const back of ["Earlier messages", "old question", "old answer", "/clear", "new question"]) expect(screen).toContain(back);

    // The same after a reconnect, which loads the conversation again.
    settings.actions.update({ clearScreen: true });
    load(user("old question"), user("/clear"), user("new question"));
    screen = await frame();
    expect(screen).toContain("new question");
    expect(screen).not.toContain("old question");
  } finally {
    t.renderer.destroy();
  }
});
