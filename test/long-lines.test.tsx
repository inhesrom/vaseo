import { afterEach, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { demoState, HOST, seed, seedPanel } from "../scripts/demo-data";
import { AppRoot } from "../src/app-root";
import { cursorLine } from "../src/keyboard/cursor";
import { focusedMotions } from "../src/keyboard/motions";

const WORDS = Array.from({ length: 40 }, (_, i) => `w${i}`).join(" ");
const LONG = `const a = "${WORDS} END";`;
const KEY = `${HOST}:w-checkout`;

let close = () => {};
afterEach(() => close());

async function mount(text = `short\n${LONG}\nshort\n`) {
  const state = demoState({ theme: "catppuccin-mocha" });
  seed(state, { workspace: "w-checkout", agent: "a-checkout" });
  seedPanel(state);
  const { ui, store } = state;
  ui.setState({ panelOpen: false });
  const hunk = (lines: string[]) => ({ oldStart: 1, oldCount: 1, newStart: 7, newCount: lines.length, lines: lines.map((content) => ({ type: "add", content })) });
  store.actions.updateChanges(KEY, (c) => ({ ...c, files: [{ path: "a.ts", isNew: false, isDeleted: false, additions: 3, deletions: 0, hunks: [hunk([LONG, "after"]), hunk(["second"])] }] }) as never);
  const base = (state.runtimes as unknown as { get: () => object }).get();
  Object.assign(state.runtimes, { get: () => ({ ...base, readFile: async () => ({ kind: "text", text, size: 1, truncated: false }) }) });
  const t = await testRender(<AppRoot state={state} />, { width: 120, height: 30 });
  close = () => t.renderer.destroy();
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await Bun.sleep(20);
      await t.renderOnce();
    }
  };
  const press = async (...keys: string[]) => {
    for (const k of keys) {
      if (k.startsWith("S-")) t.mockInput.pressArrow(k.slice(2) as "left", { shift: true });
      else if (k === "Enter") t.mockInput.pressEnter();
      else t.mockInput.pressKey(k);
      await settle();
    }
  };
  ui.actions.setFocus("main");
  return { ui, t, settle, press, frame: () => t.captureCharFrame(), line: () => cursorLine(focusedMotions(ui.getState())) };
}

test("a long line in a diff wraps, and changes and searches still land on their lines", async () => {
  const c = await mount();
  c.ui.actions.setDiffPath("a.ts");
  await c.settle();
  for (const word of ["w0 ", "w20 ", "w39 END"]) expect(c.frame()).toContain(word);
  expect(c.frame()).not.toContain("…\n");
  const rows = c.frame().split("\n");
  const at = (text: string) => rows.findIndex((r) => r.includes(text));
  const top = at("@@ -1,1 +7,2 @@");
  expect(rows[at("w39 END")]).not.toMatch(/ 7 /); // only the first row has the number
  await c.press("]", "c");
  expect(c.line()).toBe(at("@@ -1,1 +7,1 @@") - top);
  await c.press("g", "g", "/", ..."after", "Enter");
  expect(c.line()).toBe(at("after") - top);
});

test("a file scrolls sideways from any line, by key, trackpad and shifted wheel", async () => {
  const c = await mount();
  c.ui.actions.openFile("a.ts");
  await c.settle();
  expect(c.frame()).toContain("⇧←→ sideways");
  expect(c.frame()).not.toContain("END");
  await c.press("S-right", "S-right", "S-right"); // the cursor is on a short line
  expect(c.frame()).toContain('END";');
  expect(c.line()).toBe(0);
  await c.press("S-left", "S-left", "S-left", "S-left");
  expect(c.frame()).toContain("const a = ");
  const wheel = async (dir: "left" | "right" | "up" | "down", shift = false) => {
    for (let i = 0; i < 30; i++) await c.t.mockMouse.scroll(80, 8, dir, shift ? { modifiers: { shift: true } } : undefined);
    await c.settle();
  };
  for (const [there, back, shift] of [["right", "left", false], ["down", "up", true]] as const) {
    await wheel(there, shift);
    expect(c.frame()).toContain('END";');
    await wheel(back, shift);
    expect(c.frame()).toContain("const a = ");
  }
  // On the long line the cursor comes along, so the next move does not jump back.
  await c.press("j", "z", "L", "z", "L", "l");
  expect(c.frame()).not.toContain("const a = ");
});

test("a shifted wheel does not also scroll a tall file down", async () => {
  const c = await mount(`first ${LONG}\n${"line\n".repeat(200)}`);
  c.ui.actions.openFile("a.ts");
  await c.settle();
  for (let i = 0; i < 5; i++) await c.t.mockMouse.scroll(80, 8, "down", { modifiers: { shift: true } });
  await c.settle();
  expect(c.frame()).not.toContain("first");
  expect(focusedMotions(c.ui.getState()).box!()!.scrollTop).toBe(0);
});

test("a file that fits does not mention it", async () => {
  const c = await mount("one\ntwo\n");
  c.ui.actions.openFile("a.ts");
  await c.settle();
  expect(c.frame()).not.toContain("sideways");
});
