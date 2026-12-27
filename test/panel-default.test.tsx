import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testRender } from "@opentui/react/test-utils";
import { AppRoot, createAppState } from "../src/app-root";
import type { HostRuntime } from "../src/paseo/host-runtime";
import { loadUiState, persistUiState } from "../src/stores/persist";
import { createUiStore } from "../src/stores/ui";

test("the files panel is open on a first run, and stays closed once you close it", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "vaseo-")), "state.json");
  expect(loadUiState(file).panelOpen).toBe(true);
  await Bun.write(file, JSON.stringify({ sidebarVisible: true })); // saved by an older version
  const ui = createUiStore(loadUiState(file));
  expect(ui.getState().panelOpen).toBe(true);
  const stop = persistUiState(ui, file, 5);
  ui.actions.togglePanel();
  stop();
  expect(loadUiState(file).panelOpen).toBe(false);
});

for (const side of ["right", "left"] as const) {
  test(`its arrow closes and opens it (${side}), and a narrow terminal skips it`, async () => {
    const state = createAppState({ settings: { panelSide: side } });
    const { store, ui } = state;
    store.actions.addHost({ id: "h", label: "Host", url: "ws://localhost/ws" });
    store.actions.setWorkspaces("h", [{ id: "w", title: "Workspace" }] as never);
    ui.actions.selectWorkspace("h", "w");
    ui.setState({ panelOpen: true, focus: "main" });
    state.runtimes.get = () => ({ listDir: async () => {}, loadChanges: async () => {} }) as unknown as HostRuntime;
    const t = await testRender(<AppRoot state={state} />, { width: 140, height: 30 });
    const settle = async () => {
      for (let i = 0; i < 3; i++) {
        await Bun.sleep(15);
        await t.renderOnce();
      }
    };
    const click = async (id: string) => {
      const el = t.renderer.root.findDescendantById(id)!;
      await t.mockMouse.click(el.x, el.y + Math.floor(el.height / 2));
      await settle();
    };
    try {
      await settle();
      expect(t.captureCharFrame()).toContain("Files");
      await click("collapse-explorer");
      expect(ui.getState().panelOpen).toBe(false);
      expect(t.captureCharFrame()).not.toContain("Files");
      const edge = t.renderer.root.findDescendantById("panel-open")!;
      if (side === "right") expect(edge.x).toBe(139);
      await click("panel-open");
      expect(ui.getState()).toMatchObject({ panelOpen: true, focus: "panel" });

      ui.actions.setFocus("main");
      t.resize(80, 30);
      await settle();
      expect(t.captureCharFrame()).not.toContain("Files");
      ui.actions.cycleFocus(side);
      ui.actions.cycleFocus(side);
      expect(ui.getState().focus).toBe("main"); // sidebar and back, never the panel you cannot see
    } finally {
      t.renderer.destroy();
    }
  });
}
