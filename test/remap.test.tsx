import { expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { AppRoot, createAppState } from "../src/app-root";
import { COMMANDS } from "../src/keyboard/commands";
import { conflictsOf, readKeys } from "../src/keyboard/remap";

test("keys are read the way people write them, and nonsense is explained", () => {
  expect(readKeys("space w v or Ctrl+K")).toEqual(["space w v", "ctrl+k"]);
  expect(readKeys("+ or ctrl++ or Enter or ctrl+,")).toEqual(["+", "ctrl++", "enter", "ctrl+,"]);
  expect(readKeys("  ")).toEqual([]);
  expect(readKeys("space T")).toEqual(["space T"]);
  expect(readKeys("spcae x")).toContain("spcae");
  expect(readKeys("hyper+x")).toContain("hyper");
  expect(readKeys("3 x")).toContain("count");
});

test("the defaults do not conflict; a remap that hides something does", () => {
  for (const c of COMMANDS) expect([c.id, conflictsOf(c.id, c.keys, COMMANDS, COMMANDS)]).toEqual([c.id, []]);
  const at = (keys: string[]) => conflictsOf("agent.new", keys, COMMANDS, COMMANDS).map((c) => c.with);
  expect(at(["space x"])).toEqual(["Close tab (archives its agent)"]);
  expect(at(["space w"]).length).toBeGreaterThan(5); // swallows every window key
  expect(at(["j"])).toEqual(["Move down"]);
  expect(at(["space 9"])).toEqual([]);
});

test("a key is changed from the settings by mouse, warns, works, and can be put back", async () => {
  const state = createAppState();
  state.store.actions.addHost({ id: "h", label: "h", url: "ws://x/ws" });
  state.store.actions.setConnection("h", { status: "connected" });
  const t = await testRender(<AppRoot state={state} />, { width: 110, height: 30 });
  const settle = async () => {
    await Bun.sleep(20);
    await t.renderOnce();
    await t.renderOnce();
  };
  const click = async (label: string) => {
    const lines = t.captureCharFrame().split("\n");
    const y = lines.findIndex((l) => l.includes(label));
    expect([label, y >= 0]).toEqual([label, true]);
    await t.mockMouse.click(lines[y]!.indexOf(label) + 1, y);
    await settle();
  };
  const retype = async (text: string) => {
    for (let i = 0; i < 40; i++) t.mockInput.pressBackspace();
    await t.mockInput.typeText(text);
    await settle();
  };
  try {
    state.ui.actions.openModal({ kind: "settings", section: "keyboard", row: "sidebar.toggle" });
    await settle();
    await click("Toggle sidebar");
    await retype("space ,");
    expect(t.captureCharFrame()).toContain('is also "Settings"');
    await retype("space 9");
    expect(t.captureCharFrame()).not.toContain("is also");
    await click("⏎ save");
    expect(state.settings.getState().settings.keymap).toEqual({ "sidebar.toggle": ["space 9"] });
    expect(t.captureCharFrame()).toContain("changed");
    state.ui.actions.closeModal();
    await settle();
    const before = state.ui.getState().sidebarVisible;
    await t.mockInput.typeText(" 9");
    await settle();
    expect(state.ui.getState().sidebarVisible).toBe(!before);
    state.ui.actions.openModal({ kind: "keys", command: "sidebar.toggle" });
    await settle();
    await retype("");
    t.mockInput.pressEnter();
    await settle();
    expect(state.settings.getState().settings.keymap).toEqual({});
  } finally {
    t.renderer.destroy();
  }
});
