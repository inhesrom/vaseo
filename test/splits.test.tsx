import { expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { AppRoot, createAppState } from "../src/app-root";
import type { HostRuntime } from "../src/paseo/host-runtime";
import { layoutOf } from "../src/stores/ui";
import * as L from "../src/ui/workspace/layout-model";

const at = new Date().toISOString();
const agent = (id: string) => ({ id, workspaceId: "w", title: `Agent ${id}`, status: "idle", provider: "claude", createdAt: at, updatedAt: at });

async function mount(width = 160, height = 30) {
  const state = createAppState();
  const { store, ui } = state;
  store.actions.addHost({ id: "h", label: "Host", url: "ws://localhost/ws" });
  store.actions.setWorkspaces("h", [{ id: "w", title: "Workspace" }] as never);
  store.actions.setAgents("h", [agent("a"), agent("b")] as never);
  store.actions.setTerminals("h", [{ id: "t", workspaceId: "w", name: "Shell" }]);
  ui.actions.selectWorkspace("h", "w");
  ui.actions.setFocus("main");
  const sent: string[] = [];
  const typed: string[] = [];
  state.runtimes.get = () =>
    ({
      openTimeline: () => () => {}, loadChanges: async () => {}, listDir: async () => {},
      readFile: async (_w: string, path: string) => ({ kind: "text", text: `contents of ${path}`, size: 1, truncated: false }),
      send: async (id: string, text: string) => void sent.push(`${id}: ${text}`),
      attachTerminal: async (_id: string, _s: unknown, write: (e: unknown) => void) => {
        write({ type: "output", data: new TextEncoder().encode("shell screen") });
        return { write: (x: string) => typed.push(x), resize: () => {} };
      },
    }) as unknown as HostRuntime;
  const t = await testRender(<AppRoot state={state} />, { width, height });
  const settle = async () => {
    await Bun.sleep(25);
    await t.renderOnce();
  };
  await settle();
  const layout = () => layoutOf(ui.getState(), "h:w");
  return { state, ui, t, settle, layout, sent, typed, frame: () => t.captureCharFrame() };
}

test("an agent, a terminal and a file side by side; keys go only to the focused one", async () => {
  const { ui, t, settle, layout, sent, typed, frame } = await mount();
  try {
    ui.actions.updateTabs("h:w", (s) => ({ ...s, active: "a" }));
    ui.actions.updateLayout((l) => L.splitLeaf(l, "row", "term:t"));
    ui.actions.updateLayout((l) => L.splitLeaf(l, "column", "file:src/x.ts"));
    await settle();
    await settle();
    expect(frame()).toContain("shell screen");
    expect(frame()).toContain("contents of src/x.ts");
    expect(ui.getState().filePath).toBe("src/x.ts");
    // Write to the agent on the left.
    ui.actions.updateLayout((l) => L.focusLeaf(l, "l0"));
    ui.actions.setFocus("composer");
    await settle();
    await t.mockInput.typeText("hello");
    t.mockInput.pressEnter();
    await settle();
    expect(sent).toEqual(["a: hello"]);
    expect(typed).toEqual([]);
    // Closing the file closes its split.
    ui.actions.updateLayout((l) => L.focusLeaf(l, "l2"));
    ui.actions.setFocus("main");
    ui.actions.closeTab("h:w");
    await settle();
    expect(L.leaves(layout().root).map((x) => x.id)).toEqual(["l0", "l1"]);
  } finally {
    t.renderer.destroy();
  }
});

test("clicking a split focuses it, and dragging the divider resizes it", async () => {
  const { ui, t, settle, layout } = await mount();
  try {
    ui.actions.updateLayout((l) => L.splitLeaf(l, "row", "b"));
    await settle();
    const divider = () => t.renderer.root.findDescendantById("split-s1")!;
    const x = divider().x;
    await t.mockMouse.click(x - 10, 8);
    await settle();
    expect(layout().focus).toBe("l0");
    await t.mockMouse.click(x + 10, 8);
    await settle();
    expect(layout().focus).toBe("l1");
    await t.mockMouse.drag(x, 10, x - 20, 10);
    await settle();
    expect(divider().x).toBeLessThan(x - 15);
  } finally {
    t.renderer.destroy();
  }
});

test("a narrow screen shows one split with every tab, and the splits come back", async () => {
  const { ui, t, settle, layout, frame } = await mount(56, 24);
  try {
    ui.actions.updateLayout((l) => L.splitLeaf(l, "row", "term:t"));
    if (ui.getState().sidebarVisible) ui.actions.toggleSidebar();
    await settle();
    expect(t.renderer.root.findDescendantById("split-s1")).toBeUndefined();
    t.resize(160, 24);
    await settle();
    expect(t.renderer.root.findDescendantById("split-s1")).toBeDefined();
    expect(frame()).toContain("Agent a");
    expect(L.leaves(layout().root)).toHaveLength(2);
  } finally {
    t.renderer.destroy();
  }
});
