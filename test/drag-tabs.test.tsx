import { expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { AppRoot, createAppState } from "../src/app-root";
import type { HostRuntime } from "../src/paseo/host-runtime";
import { layoutOf } from "../src/stores/ui";
import * as L from "../src/ui/workspace/layout-model";

async function mount(names: string[], width = 160) {
  const state = createAppState();
  const { store, ui } = state;
  const at = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString();
  store.actions.addHost({ id: "h", label: "Host", url: "ws://localhost/ws" });
  store.actions.setWorkspaces("h", [{ id: "w", title: "Workspace" }] as never);
  store.actions.setAgents("h", names.map((title, i) => ({ id: `a${i}`, workspaceId: "w", title, status: "idle", provider: "claude", createdAt: at(i), updatedAt: at(i) })) as never);
  ui.actions.selectWorkspace("h", "w");
  ui.actions.setFocus("main");
  state.runtimes.get = () => ({ openTimeline: () => () => {}, loadChanges: async () => {}, listDir: async () => {} }) as unknown as HostRuntime;
  const t = await testRender(<AppRoot state={state} />, { width, height: 24 });
  const settle = async (ms = 25) => {
    await Bun.sleep(ms);
    await t.renderOnce();
    await t.renderOnce();
  };
  await settle();
  const tabs = () => ui.getState().tabs["h:w"]!;
  /** A tab on screen, by the number of its agent. */
  const box = (n: number) => t.renderer.root.findDescendantById(`tab-a${n}`)!;
  return { ui, store, t, settle, tabs, box, mouse: t.mockMouse, layout: () => layoutOf(ui.getState(), "h:w") };
}

test("dragging a tab moves it past the others while the button is down, both ways", async () => {
  const { ui, store, t, settle, tabs, box, mouse } = await mount(["One", "A much longer name", "Three"]);
  try {
    expect(tabs().tabs).toEqual(["a0", "a1", "a2"]);
    const y = box(0).y;
    const [grab, half] = [box(0).x + 4, Math.ceil(box(1).width / 2)];
    await mouse.pressDown(grab, y);
    await settle();
    expect(tabs().active).toBe("a0");
    await mouse.moveTo(grab + half - 1, y);
    await settle();
    expect(tabs().tabs).toEqual(["a0", "a1", "a2"]); // not half past it yet
    await mouse.moveTo(grab + half, y);
    await settle();
    expect(tabs().tabs).toEqual(["a1", "a0", "a2"]);
    // Leaving the bar does not let go of it.
    await mouse.moveTo(155, y + 6);
    await settle();
    expect(tabs().tabs).toEqual(["a1", "a2", "a0"]);
    await mouse.release(155, y + 6);
    await settle();
    expect(tabs().active).toBe("a0");
    expect(t.renderer.getSelection()?.getSelectedText() ?? "").toBe("");
    // Let go: moving about does nothing more.
    await mouse.moveTo(box(1).x, y);
    await settle();
    expect(tabs().tabs).toEqual(["a1", "a2", "a0"]);
    // The daemon's next list does not put it back.
    store.actions.upsertAgent("h", { ...store.getState().hosts.h!.agents.a1!, title: "Renamed" });
    await settle();
    expect(tabs().tabs).toEqual(["a1", "a2", "a0"]);
    await mouse.drag(box(0).x + 2, y, box(1).x, y);
    await settle();
    expect(tabs().tabs).toEqual(["a0", "a1", "a2"]);
    expect(ui.getState().modal).toBeNull();
  } finally {
    t.renderer.destroy();
  }
});

test("a click only opens a tab, also in a bar with more tabs than fit, which stays as it is", async () => {
  const { t, settle, tabs, box, mouse } = await mount(Array.from({ length: 12 }, (_, i) => `Agent number ${i}`), 120);
  try {
    const order = tabs().tabs;
    await mouse.click(box(11).x + 3, box(11).y); // opened first: the latest agent
    await settle();
    const x = box(10).x;
    await mouse.click(x + 3, box(10).y);
    await settle();
    expect(tabs().active).toBe("a10");
    expect(box(10).x).toBe(x);
    expect(tabs().tabs).toEqual(order);
  } finally {
    t.renderer.destroy();
  }
});

test("held at the end of a full bar, a tab goes on past the ones out of sight", async () => {
  const { t, settle, tabs, box, mouse } = await mount(Array.from({ length: 9 }, (_, i) => `Agent number ${i}`), 120);
  try {
    const y = box(8).y;
    await mouse.pressDown(box(8).x + 3, y);
    await mouse.moveTo(1, y); // well left of the bar
    await settle();
    const start = tabs().tabs.indexOf("a8");
    expect(start).toBeGreaterThan(0);
    await settle(1000);
    expect(tabs().tabs.indexOf("a8")).toBeLessThan(start - 1);
    expect(box(8)).toBeDefined();
    await mouse.release(1, y);
    const end = tabs().tabs.indexOf("a8");
    await settle(400);
    expect(tabs().tabs.indexOf("a8")).toBe(end);
  } finally {
    t.renderer.destroy();
  }
});

test("each split keeps its own order", async () => {
  const { ui, t, settle, layout, mouse } = await mount(["One", "Two"], 180);
  try {
    ui.actions.updateLayout((l) => L.updateLeaf(L.splitLeaf(l, "row", "file:x.ts"), "l1", (s) => ({ ...s, tabs: [...s.tabs, "file:y.ts"] })));
    ui.actions.updateLayout((l) => L.focusLeaf(l, "l0"));
    await settle();
    const [x, y] = ["file:x.ts", "file:y.ts"].map((id) => t.renderer.root.findDescendantById(`tab-${id}`)!);
    await mouse.drag(x!.x + 2, x!.y, y!.x + y!.width, y!.y);
    await settle();
    expect(L.leaves(layout().root).map((l) => l.tabs.tabs)).toEqual([["a0", "a1"], ["file:y.ts", "file:x.ts"]]);
    expect(layout().focus).toBe("l1");
  } finally {
    t.renderer.destroy();
  }
});
