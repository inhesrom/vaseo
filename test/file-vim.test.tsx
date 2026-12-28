import { afterEach, describe, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { AppRoot, createAppState } from "../src/app-root";
import { cursorPos } from "../src/keyboard/cursor";
import { focusedMotions, listMove } from "../src/keyboard/motions";
import { findChar, nextWord, paragraph, previousWord, textBefore, textBetween, wordAt, wordEnd, type Pos } from "../src/keyboard/text-motions";
import type { HostRuntime } from "../src/paseo/host-runtime";

const CODE = [
  "import { a } from './a';", // 0
  "",
  "export function add(one, two) {", // 2
  "\treturn one + two; // 日本 sum",
  "}",
  "",
  `const long = "${"x".repeat(150)}end";`, // 6
  ...Array.from({ length: 50 }, (_, i) => `line ${i + 8} add`),
];
let close = () => {};
afterEach(() => close());

async function mount() {
  const state = createAppState();
  const { store, ui } = state;
  store.actions.addHost({ id: "h", label: "Host", url: "ws://localhost/ws" });
  store.actions.setProjects("h", [{ projectId: "p", projectDisplayName: "proj" }] as never);
  store.actions.setWorkspaces("h", Array.from({ length: 9 }, (_, i) => ({ id: `w${i}`, projectId: "p", title: `space ${i}`, activityAt: `2026-01-0${9 - i}T00:00:00Z` })) as never);
  ui.actions.selectWorkspace("h", "w0");
  state.runtimes.get = () => ({ providers: async () => ({ entries: [] }), loadChanges: async () => {}, listDir: async () => {}, readFile: async () => ({ kind: "text", text: CODE.join("\n"), size: 1, truncated: false }) }) as unknown as HostRuntime;
  const t = await testRender(<AppRoot state={state} />, { width: 110, height: 26 });
  close = () => t.renderer.destroy();
  const copied: string[] = [];
  t.renderer.copyToClipboardOSC52 = ((text: string) => !!copied.push(text)) as never;
  const settle = async () => {
    for (let i = 0; i < 2; i++) {
      await Bun.sleep(15);
      await t.renderOnce();
    }
  };
  /** Types "3w" as 3 then w; <Esc> and <C-e> as in vim. */
  const type = async (text: string) => {
    for (const k of text.match(/<[^>]+>|./gsu) ?? []) {
      if (k === "<Esc>") {
        t.mockInput.pressEscape();
        await Bun.sleep(60);
      } else if (k.startsWith("<C-")) t.mockInput.pressKey(k[3]!, { ctrl: true });
      else t.mockInput.pressKey(k);
      await Bun.sleep(2);
    }
    await settle();
  };
  ui.actions.setFilePath("a.ts");
  ui.actions.setFocus("main");
  await settle();
  await settle();
  const view = () => focusedMotions(ui.getState());
  const at = () => {
    const p = cursorPos(view())!;
    return [p.line, p.col];
  };
  return { state, ui, t, type, settle, at, view, copied, frame: () => t.captureCharFrame() };
}

test("the cursor has a column: h l 0 ^ $, words, and j keeps to it", async () => {
  const { type, at } = await mount();
  expect(at()).toEqual([0, 0]);
  await type("w");
  expect(at()).toEqual([0, 7]);
  await type("3l2h");
  expect(at()).toEqual([0, 8]);
  await type("$");
  expect(at()).toEqual([0, CODE[0]!.length - 1]);
  await type("jj");
  expect(at()).toEqual([2, CODE[2]!.length - 1]); // $ keeps to the ends of lines
  await type("0j^");
  expect(at()).toEqual([3, 1]);
  await type("2e");
  expect(at()).toEqual([3, 10]);
  await type("bb");
  expect(at()).toEqual([3, 1]);
  await type("k10lj");
  expect(at()).toEqual([3, 11]);
  await type("gg");
  expect(at()[0]).toBe(0);
  await type("5gg");
  expect(at()[0]).toBe(4);
});

test("f t and ; find a character, * the word, and { } H L move by screen and paragraph", async () => {
  const { type, at, ui } = await mount();
  await type("jjfo");
  expect(at()).toEqual([2, 3]);
  await type(";");
  expect(at()).toEqual([2, 13]);
  await type("2;");
  expect(at()).toEqual([2, 27]);
  await type("Fa");
  expect(at()).toEqual([2, 16]);
  await type("*");
  expect([at(), ui.getState().search]).toEqual([[7, 7], { query: "add", at: "2/51" }]);
  await type("n");
  expect(at()).toEqual([8, 7]);
  await type("gg}");
  expect(at()).toEqual([1, 0]);
  await type("}");
  expect(at()).toEqual([5, 0]);
  await type("L");
  const [bottom] = at();
  await type("H");
  expect(at()[0]).toBe(0);
  await type("3L");
  expect(at()[0]).toBe(bottom! - 2);
  expect(ui.getState().modal).toBeNull(); // H is not "hosts" here
});

test("z and ^E scroll around the cursor, and a long line scrolls sideways", async () => {
  const { type, at, view, frame } = await mount();
  await type("20Gzt");
  expect([at()[0], view().box!()!.scrollTop]).toEqual([19, 19]);
  await type("zb<C-e><C-e>");
  expect(at()[0]).toBe(19);
  expect(view().box!()!.scrollTop).toBe(19 - view().box!()!.viewport.height + 3);
  await type("7G");
  expect(frame()).not.toContain('end";');
  await type("$");
  expect(frame()).toContain('end";');
  expect(frame()).toContain(" 7 │"); // the numbers stay
  await type("0");
  expect(frame()).toContain("const long");
});

test("y copies a line, lines, or up to a motion; v selects characters and V lines", async () => {
  const { type, copied, at, ui } = await mount();
  await type("yy");
  await type("wyw");
  await type("y$");
  await type("jjy2e");
  await type("0yfn");
  await type("jyj");
  await type("0wvey");
  expect(ui.getState().visual).toBeNull();
  await type("Vjy");
  await type("ggyj");
  expect(copied).toEqual([
    CODE[0]!, "{ ", CODE[0]!.slice(7), "function add", "export fun",
    `${CODE[3]}\n${CODE[4]}`, "return", `${CODE[3]}\n${CODE[4]}`, `${CODE[0]}\n`,
  ]);
  await type("ggvjj<Esc>");
  expect([at(), ui.getState().visual]).toEqual([[2, 0], null]);
  await type("v2l3hd"); // nothing to delete: read-only
  expect(ui.getState().visual).not.toBeNull();
  await type("v");
  expect(ui.getState().filePath).toBe("a.ts");
  await type("<Esc>");
  expect(ui.getState().filePath).toBe("a.ts"); // Esc does not close a file
});

test("a click puts the cursor on that character, wide ones and tabs included", async () => {
  const { t, at, frame, settle } = await mount();
  const y = frame().split("\n").findIndex((l) => l.includes("return one"));
  const x = [...frame().split("\n")[y]!].join("").indexOf("return");
  await t.mockMouse.click(x + 7, y);
  await settle();
  expect(at()).toEqual([3, 8]);
});

test("counts work in the sidebar, the files panel and dialogs", async () => {
  const { state, ui, type, t, settle } = await mount();
  ui.actions.setFocus("sidebar");
  ui.actions.setCursor("h:ws:w0");
  await type("5j");
  expect(ui.getState().cursor).toBe("h:ws:w5");
  await type("2k");
  expect(ui.getState().cursor).toBe("h:ws:w3");
  await type("3G");
  expect(ui.getState().cursor).toBe("h:ws:w1");
  await type("2gg");
  expect(ui.getState().cursor).toBe("h:ws:w0");

  const key = "h:w0";
  state.store.actions.updateFiles(key, (f) => ({ ...f, cwd: "/r", listings: { "": { loading: false, error: null, entries: Array.from({ length: 12 }, (_, i) => ({ name: `f${10 + i}`, path: `f${10 + i}`, kind: "file", size: 1 })) } } }) as never);
  ui.actions.openPanel("files");
  await settle();
  await type("7j3k");
  t.mockInput.pressEnter();
  await settle();
  expect(ui.getState().filePath).toBe("f14");

  ui.actions.openModal({ kind: "settings", section: "appearance" });
  await settle();
  const before = state.settings.getState().settings.panelSide;
  await type("7j");
  t.mockInput.pressEnter();
  await settle();
  expect(state.settings.getState().settings.panelSide).not.toBe(before);
});

describe("motions", () => {
  const lines = ["foo.bar  baz", "", "  qux", "x"];
  const walk = (step: (p: Pos) => Pos, from: Pos, n: number) => Array.from({ length: n }, () => ((from = step(from)), `${from.line}:${from.col}`)).join(" ");
  test("words", () => {
    expect(walk((p) => nextWord(lines, p), { line: 0, col: 0 }, 7)).toBe("0:3 0:4 0:9 1:0 2:2 3:0 3:0");
    expect(walk((p) => nextWord(lines, p, true), { line: 0, col: 0 }, 2)).toBe("0:9 1:0");
    expect(walk((p) => wordEnd(lines, p), { line: 0, col: 0 }, 5)).toBe("0:2 0:3 0:6 0:11 2:4");
    expect(walk((p) => previousWord(lines, p), { line: 3, col: 0 }, 6)).toBe("2:2 1:0 0:9 0:4 0:3 0:0");
    expect(nextWord([""], { line: 0, col: 0 })).toEqual({ line: 0, col: 0, end: true });
    expect(wordAt("  foo.bar", 0)).toBe("foo");
    expect(wordAt("...", 1)).toBeNull();
  });
  test("characters, paragraphs and text between", () => {
    expect(findChar("a,b,c,d", 0, { key: "f", char: "," }, 2)).toBe(3);
    expect(findChar("a,b,c,d", 0, { key: "t", char: "," }, 1, true)).toBe(2);
    expect(findChar("a,b,c,d", 6, { key: "T", char: "," }, 1)).toBe(6);
    expect(findChar("abc", 0, { key: "f", char: "z" }, 1)).toBeNull();
    expect([paragraph(lines, 0, 1), paragraph(lines, 1, 1), paragraph(lines, 3, -1), paragraph(lines, 0, -1)]).toEqual([1, 3, 1, 0]);
    expect(textBetween(["日本語", "b"], { line: 1, col: 0 }, { line: 0, col: 1 })).toBe("本語\nb");
    expect(textBefore(lines, { line: 0, col: 9 }, { line: 2, col: 2 })).toBe("baz\n");
  });
  test("lists", () => {
    const move = (name: string, extra = {}, n = 1, counted = false) => listMove({ name, ...extra }, 5, 20, 10, n, counted);
    expect([move("j", {}, 3), move("k", {}, 9), move("d", { ctrl: true }), move("g", { shift: true }), move("g", { shift: true }, 4, true), move("home"), move("k", { ctrl: true }), move("x")]).toEqual([8, 0, 10, 20, 3, 0, null, null]);
  });
});
