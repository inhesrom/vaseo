import { afterEach, describe, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { demoState, HOST, seed, seedPanel } from "../scripts/demo-data";
import { AppRoot } from "../src/app-root";
import { cursorLine } from "../src/keyboard/cursor";
import { focusedMotions } from "../src/keyboard/motions";
import type { DiffFile, DiffHunk } from "../src/paseo/changes";
import { agrees, compare, fileHunks, keepWorkedOut, linesOf, undo, type FileSources } from "../src/paseo/file-diff";
import { itemsBetween, layoutRows } from "../src/ui/changes/rows";

const file = (extra: Partial<DiffFile> = {}): DiffFile => ({ path: "a.ts", isNew: false, isDeleted: false, additions: 0, deletions: 0, status: "too_large", hunks: [], ...extra });
const lines = (n: number, name = "line") => Array.from({ length: n }, (_, i) => `${name} ${i + 1}`);
const counted = (hunks: DiffHunk[]) => {
  const n = (type: string) => hunks.flatMap((h) => h.lines).filter((l) => l.type === type).length;
  return { additions: n("add"), deletions: n("remove") };
};

describe("working out a diff the daemon left out", () => {
  const v1 = lines(40);
  const v2 = [...v1.slice(0, 5), "added early", ...v1.slice(5)];
  const v3 = v2.filter((l) => l !== "line 30");
  const v4 = [...v3, "not committed"];
  const history: Record<string, DiffHunk[]> = { second: compare(v2, v3)!, first: compare(v1, v2)! };
  const from = (extra: Partial<FileSources> = {}): FileSources => ({
    read: async () => v4, uncommitted: async () => compare(v3, v4), commits: async () => ["second", "first"], commit: async (sha) => history[sha]!, ...extra,
  });

  test("a change can be undone, anywhere in a file and down to nothing", () => {
    expect(undo(v3, compare(v1, v3)!)).toEqual(v1);
    expect(undo([], compare(v1, [])!)).toEqual(v1);
    expect(undo(v1, compare([], v1)!)).toEqual([]);
    expect(undo(["x"], compare(["a"], ["b"])!)).toBeNull();
    expect(linesOf("a\n\nb\n")).toEqual(["a", "", "b"]);
  });

  test("several commits and uncommitted work, against each side", async () => {
    const committed = compare(v1, v3)!;
    expect(await fileHunks(file(counted(committed)), "base", from())).toEqual(committed);
    const all = compare(v1, v4)!;
    expect(await fileHunks(file(counted(all)), "all", from())).toEqual(all);
  });

  test("new files need no commits, and one commit is taken as it is", async () => {
    const isNew = file({ isNew: true, additions: v4.length });
    const never = async () => { throw new Error("not needed"); };
    expect((await fileHunks(isNew, "uncommitted", from({ commits: never, uncommitted: never })))![0]).toMatchObject({ newStart: 1, newCount: v4.length });
    const one = from({ commits: async () => ["first"], uncommitted: never, read: never });
    expect(await fileHunks(file(counted(history.first!)), "base", one)).toBe(history.first!);
  });

  test("anything uncertain is not shown", async () => {
    expect(await fileHunks(file({ additions: 9, deletions: 1 }), "base", from())).toBeNull(); // not what the daemon counted
    expect(await fileHunks(file(), "base", from({ uncommitted: async () => undefined }))).toBeNull();
    expect(agrees({ additions: 3, deletions: 2 }, compare(["a"], ["b", "c"])!)).toBe(true); // git paired lines differently
  });

  test("a refresh keeps it while the counts stay the same", () => {
    const done = file({ additions: 1, status: undefined, hunks: compare([], ["x"])!, workedOutAt: 5 });
    expect(keepWorkedOut([done], [file({ additions: 1 })])[0]!.hunks).toBe(done.hunks);
    expect(keepWorkedOut([done], [file({ additions: 2 })])[0]!.status).toBe("too_large");
  });
});

test("rows are found without drawing them, also inside a wrapped line", () => {
  const rows = layoutRows(compare([], ["short", "x".repeat(25), "end"])!, 10);
  expect([rows.starts, rows.total]).toEqual([[0, 1, 2, 5], 6]);
  expect(itemsBetween(rows, 3, 5)).toEqual([2, 3]);
  expect(itemsBetween(rows, -10, 100)).toEqual([0, 4]);
});

let close = () => {};
afterEach(() => close());

async function mount(diff: DiffFile, loadFileDiff: (path: string) => void = () => {}) {
  const state = demoState({ theme: "catppuccin-mocha" });
  seed(state, { workspace: "w-checkout", agent: "a-checkout" });
  seedPanel(state);
  const { ui, store } = state;
  const key = `${HOST}:w-checkout`;
  ui.setState({ panelOpen: false });
  store.actions.updateChanges(key, (c) => ({ ...c, files: [diff] }));
  const base = (state.runtimes as unknown as { get: () => object }).get();
  Object.assign(state.runtimes, { get: () => ({ ...base, loadFileDiff: async (_: string, path: string) => loadFileDiff(path) }) });
  const t = await testRender(<AppRoot state={state} />, { width: 120, height: 30 });
  close = () => t.renderer.destroy();
  ui.actions.setFocus("main");
  ui.actions.setDiffPath("a.ts");
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await Bun.sleep(15);
      await t.renderOnce();
    }
  };
  await settle();
  return { t, ui, store, key, settle, frame: () => t.captureCharFrame(), view: () => focusedMotions(ui.getState()) };
}

const BIG = 20_000;
const big = () => file({ isNew: true, additions: BIG, status: undefined, hunks: compare([], lines(BIG, "const row ="))! });

test("a very large diff draws a few screens, and every scroll shows its lines in the next frame", async () => {
  const c = await mount(big());
  const drawn = () => {
    let n = 0;
    const walk = (r: { getChildren: () => unknown[] }) => { n++; for (const x of r.getChildren()) walk(x as never); };
    walk(c.t.renderer.root as never);
    return n;
  };
  expect(c.frame()).toContain("const row = 1 ");
  expect(drawn()).toBeLessThan(600);
  const box = c.view().box!()!;
  const rows = box.viewport.height;
  // Straight to one frame after the scroll: no waiting for anything to be drawn later.
  for (const top of [1, 7, rows, rows * 2 + 3, 9_000, 19_000, 500, 0]) {
    box.scrollTo(top);
    await c.t.renderOnce();
    const screen = c.frame().split("\n").slice(box.viewport.y, box.viewport.y + rows);
    for (let i = Math.max(0, 1 - top); i < rows; i++) expect(screen[i]).toMatch(new RegExp(`const row = ${top + i}(\\D|$)`));
    expect(drawn()).toBeLessThan(600);
  }
});

test("G and search work on lines that were not drawn", async () => {
  const c = await mount(big());
  c.t.mockInput.pressKey("g", { shift: true });
  await c.settle();
  expect(c.frame()).toContain(`const row = ${BIG}`);
  expect(cursorLine(c.view())).toBe(BIG);
  for (const k of ["/", ..."row = 12345"]) c.t.mockInput.pressKey(k);
  c.t.mockInput.pressEnter();
  await c.settle();
  expect(c.frame()).toContain("const row = 12345");
  expect(cursorLine(c.view())).toBe(12345);
});

test("a diff that was left out is asked for, and appears when it is there", async () => {
  const asked: string[] = [];
  const c = await mount(file({ isNew: true, additions: 3 }), (p) => asked.push(p));
  expect(asked).toContain("a.ts");
  expect(c.frame()).not.toContain("too large");
  c.store.actions.updateChanges(c.key, (s) => ({ ...s, files: [file({ isNew: true, additions: 3, status: undefined, hunks: compare([], ["one", "two", "three"])!, workedOutAt: Date.now() })] }));
  await c.settle();
  expect(c.frame()).toContain("three");
  c.store.actions.updateChanges(c.key, (s) => ({ ...s, files: [file({ additions: 3, workedOutAt: Date.now() })] }));
  await c.settle();
  expect(c.frame()).toContain("over 2 MB");
  expect(c.frame()).toContain("Open the file");
});
