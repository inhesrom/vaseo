import { describe, expect, test } from "bun:test";
import * as L from "../src/ui/workspace/layout-model";
import { closeTab, emptyTabs, openTab } from "../src/ui/workspace/tabs-model";

const tabs = (...ids: string[]) => ids.reduce((t, id) => openTab(t, id), emptyTabs());
const area = { x: 0, y: 0, width: 101, height: 40 };
/** [ l0 | l1 ]
 *  [ l0 | l2 ]  with l2 focused */
const three = () => L.splitLeaf(L.splitLeaf(L.single(tabs("a")), "row", "b"), "column", "c");
const shape = (n: L.LayoutNode): unknown => (n.type === "leaf" ? n.tabs.tabs.join(",") : [n.dir, shape(n.a), shape(n.b)]);

describe("splits", () => {
  test("tab ids name their kind; a bare id is an agent", () => {
    expect(L.parseTab("a-1")).toEqual({ kind: "agent", ref: "a-1" });
    expect(L.parseTab(L.tabId("file", "src/a:b.ts"))).toEqual({ kind: "file", ref: "src/a:b.ts" });
    expect(L.parseTab(L.tabId("pr"))).toEqual({ kind: "pr", ref: "" });
  });
  test("splitting shows the same tab unless told otherwise, and focuses the new side", () => {
    const l = L.splitLeaf(L.single(tabs("a", "b")), "row");
    expect(shape(l.root)).toEqual(["row", "a,b", "b"]);
    expect(L.focusedLeaf(l).tabs.tabs).toEqual(["b"]);
    expect(shape(three().root)).toEqual(["row", "a", ["column", "b", "c"]]);
  });
  test("closing a leaf gives its space to its sibling and focuses a neighbour", () => {
    const l = L.closeLeaf(three());
    expect(shape(l.root)).toEqual(["row", "a", "b"]);
    expect(L.focusedLeaf(l).tabs.active).toBe("b");
    expect(L.closeLeaf(L.single(tabs("a")))).toEqual(L.single(tabs("a")));
  });
  test("closing the last tab closes the leaf, but the last leaf stays and is empty", () => {
    const l = three();
    expect(shape(L.updateLeaf(l, l.focus, (t) => closeTab(t)).root)).toEqual(["row", "a", "b"]);
    const one = L.updateLeaf(L.single(tabs("a")), "l0", (t) => closeTab(t));
    expect(shape(one.root)).toBe("");
  });
  test("moving goes to the visible neighbour, and stops at the edges", () => {
    const l = three();
    expect(L.neighbour(l, "left", area)).toBe("l0");
    expect(L.neighbour(l, "up", area)).toBe("l1");
    expect(L.neighbour(l, "right", area)).toBeNull();
    expect(L.neighbour(l, "down", area)).toBeNull();
    expect(L.neighbour(L.focusLeaf(l, "l0"), "right", area)).toBe("l1");
  });
  test("the pieces always add up to the whole, however small", () => {
    for (const [width, height] of [[101, 40], [7, 5], [3, 2]] as const) {
      const r = L.leafRects(three().root, { x: 0, y: 0, width, height });
      const [a, b, c] = ["l0", "l1", "l2"].map((id) => r.get(id)!) as [L.Rect, L.Rect, L.Rect];
      expect(a.width + 1 + b.width).toBe(width);
      expect(b.height + c.height).toBe(height);
      for (const x of [a, b, c]) expect(Math.min(x.width, x.height)).toBeGreaterThan(0);
    }
  });
  test("resizing moves the nearest divider, towards or away from the focused side", () => {
    const l = L.resizeFocused(three(), "row", 0.1);
    expect((l.root as L.Split).ratio).toBeCloseTo(0.4);
    expect((L.resizeFocused(L.focusLeaf(l, "l0"), "row", 0.1).root as L.Split).ratio).toBeCloseTo(0.5);
    expect((L.setRatio(l, "s1", 5).root as L.Split).ratio).toBe(0.9);
  });
  test("equalize gives three columns a third each", () => {
    const l = L.equalize(L.splitLeaf(L.splitLeaf(L.single(tabs("a")), "row", "b"), "row", "c"));
    expect([...L.leafRects(l.root, { x: 0, y: 0, width: 92, height: 9 }).values()].map((r) => r.width)).toEqual([30, 30, 30]);
  });
  test("an open tab is revealed where it is instead of opened twice", () => {
    const l = L.revealTab(three(), "a")!;
    expect(l.focus).toBe("l0");
    expect(L.revealTab(l, "nope")).toBeNull();
  });
  test("tabs of things that are gone leave every split", () => {
    expect(shape(L.pruneLayout(three(), (id) => id !== "b").root)).toEqual(["row", "a", "c"]);
    const twice = L.splitLeaf(L.single(tabs("a", "b")), "row", "a");
    expect(shape(L.closeEverywhere(twice, "a").root)).toBe("b");
  });
  test("a saved layout is checked before use", () => {
    const l = three();
    const back = L.sanitizeLayout(JSON.parse(JSON.stringify(l)))!;
    expect(shape(back.root)).toEqual(shape(l.root));
    expect(back.next).toBeGreaterThan(2);
    for (const bad of [null, {}, { root: { type: "leaf" } }, { root: { ...(l.root as object), a: null } }, { root: { type: "split", id: "s", dir: "row", ratio: 1, a: { type: "leaf", id: "x", tabs: emptyTabs() }, b: { type: "leaf", id: "x", tabs: emptyTabs() } } }]) expect(L.sanitizeLayout(bad)).toBeNull();
  });
});
