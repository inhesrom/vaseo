// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { describe, expect, test } from "bun:test";
import { placeRows, scrollToShow } from "../src/ui/sidebar/layout";

const p = (key: string) => ({ kind: "project", key }) as any;
const w = (key: string) => ({ kind: "workspace", key }) as any;

describe("sidebar layout", () => {
  const rows = [p("A"), w("a1"), w("a2"), p("B"), w("b1")];
  const { placed, totalLines } = placeRows(rows);

  test("heights and gaps", () => {
    expect(placed.map((r) => [r.top, r.height])).toEqual([[0, 1], [1, 1], [2, 1], [3, 2], [5, 1]]);
    expect(totalLines).toBe(6);
  });

  test("scrolls down just enough, and up to the project header (skipping its gap)", () => {
    expect(scrollToShow(placed, totalLines, "b1", 0, 3)).toBe(3);
    expect(scrollToShow(placed, totalLines, "B", 3, 3)).toBe(3);
    expect(scrollToShow(placed, totalLines, "B", 5, 2)).toBe(4);
    expect(scrollToShow(placed, totalLines, "A", 3, 3)).toBe(0);
  });

  test("consecutive empty projects stack without gaps", () => {
    const e = (key: string) => ({ kind: "project", key, workspaceCount: 0 }) as any;
    const r = placeRows([p("A"), w("a1"), e("E1"), e("E2"), e("E3")]);
    expect(r.placed.map((x) => x.gapBefore)).toEqual([false, false, true, false, false]);
    expect(r.totalLines).toBe(6);
  });

  test("status headers get gaps too, and a detail line makes a row taller", () => {
    const r = placeRows([{ kind: "status", key: "S" } as any, { ...w("a"), detail: "host" }, { kind: "status", key: "T" } as any, w("b")]);
    expect(r.placed.map((x) => [x.top, x.height])).toEqual([[0, 1], [1, 2], [3, 2], [5, 1]]);
  });

  test("clamps when content shrinks", () => expect(scrollToShow(placed, 3, "zzz", 6, 5)).toBe(0));
});
