// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { describe, expect, test } from "bun:test";
import { activateTab, closeTab, cycleTab, emptyTabs, moveTab, openTab, previousTab, pruneTabs, selectTabIndex } from "../src/ui/workspace/tabs-model";

const three = () => openTab(openTab(openTab(emptyTabs(), "a"), "b"), "c");

describe("tabs model", () => {
  test("open appends and activates; reopening just activates", () => {
    const s = three();
    expect(s.tabs).toEqual(["a", "b", "c"]);
    expect(s.active).toBe("c");
    const r = openTab(s, "a");
    expect(r.tabs).toEqual(["a", "b", "c"]);
    expect(r.active).toBe("a");
  });

  test("open after active inserts next to it", () => {
    const s = openTab(activateTab(three(), "a"), "d", { after: "active" });
    expect(s.tabs).toEqual(["a", "d", "b", "c"]);
  });

  test("closing the active tab returns to the most recently used", () => {
    let s = activateTab(three(), "a"); // mru: a, c, b
    s = closeTab(s);
    expect(s.active).toBe("c");
    expect(s.tabs).toEqual(["b", "c"]);
  });

  test("closing an inactive tab keeps the active one", () => {
    const s = closeTab(three(), "a");
    expect(s.active).toBe("c");
    expect(s.tabs).toEqual(["b", "c"]);
  });

  test("closing the last tab leaves none active", () => {
    expect(closeTab(openTab(emptyTabs(), "a")).active).toBeNull();
  });

  test("cycle wraps both ways; select by index", () => {
    expect(cycleTab(three(), 1).active).toBe("a");
    expect(cycleTab(three(), -1).active).toBe("b");
    expect(selectTabIndex(three(), 1).active).toBe("b");
    expect(selectTabIndex(three(), 9).active).toBe("c");
  });

  test("previousTab flips between the last two", () => {
    const s = previousTab(three());
    expect(s.active).toBe("b");
    expect(previousTab(s).active).toBe("c");
  });

  test("moveTab puts a tab at an index and keeps what is open", () => {
    expect(moveTab(three(), "a", 1)).toEqual({ ...three(), tabs: ["b", "a", "c"] });
    expect(moveTab(three(), "c", 0).tabs).toEqual(["c", "a", "b"]);
    expect(moveTab(three(), "a", 9).tabs).toEqual(["b", "c", "a"]);
    const s = three();
    expect([moveTab(s, "b", 1), moveTab(s, "zz", 0)]).toEqual([s, s]);
  });

  test("prune removes dead agents and keeps identity when nothing changes", () => {
    const s = three();
    expect(pruneTabs(s, () => true)).toBe(s);
    const p = pruneTabs(s, (id) => id !== "c");
    expect(p.tabs).toEqual(["a", "b"]);
    expect(p.active).toBe("b");
  });
});

import { dropSlot, fitTabs } from "../src/ui/workspace/TabBar";

describe("fitTabs", () => {
  const specs = Array.from({ length: 6 }, (_, i) => ({ id: String(i), label: "x", width: 10 }));
  test("everything fits", () => expect(fitTabs(specs.slice(0, 2), 0, 100)).toEqual({ start: 0, end: 2 }));
  test("window always contains the active tab", () => {
    const r = fitTabs(specs, 5, 34); // budget 30 → 3 tabs
    expect(r.end).toBe(6);
    expect(r.start).toBe(3);
  });
  test("grows right from the active tab first", () => expect(fitTabs(specs, 1, 34)).toEqual({ start: 1, end: 4 }));
  test("stays where it was while the active tab is on screen, and moves no further than it must", () => {
    expect(fitTabs(specs, 3, 34, 1)).toEqual({ start: 1, end: 4 });
    expect(fitTabs(specs, 4, 34, 1)).toEqual({ start: 2, end: 5 });
    expect(fitTabs(specs, 0, 34, 1)).toEqual({ start: 0, end: 3 });
    expect(fitTabs(specs, 5, 34, 99)).toEqual({ start: 3, end: 6 });
  });
});

test("a dragged tab changes place once it is half past a neighbour, whatever their widths", () => {
  const others = [10, 30, 6];
  expect([-5, 0, 4, 5, 10, 24, 25, 40, 42, 43, 99].map((x) => dropSlot(others, x))).toEqual([0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3]);
  expect(dropSlot([], 7)).toBe(0);
});
