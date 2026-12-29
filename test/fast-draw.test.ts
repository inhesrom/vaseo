import { expect, test } from "bun:test";
import { drawFast, type DrawnTerminal } from "../src/web/fast-draw";

/** ghostty-web as far as drawing goes: it asks for each row, and draws each of its cells. */
function terminal(rows: string[], flags = 0) {
  const cols = rows[0]!.length;
  const log = { reads: 0, updates: 0, drawn: [] as string[], writes: [] as unknown[] };
  const pool = [...rows.join("")].map((c) => ({ codepoint: c.codePointAt(0)!, flags, grapheme_len: 0, hyperlink_id: 0 }));
  const wasmTerm = {
    cols, rows: rows.length,
    update: () => void log.updates++,
    getViewport: () => (log.reads++, pool),
    getLine(y: number) {
      return this.getViewport().slice(y * cols, (y + 1) * cols).map((c) => ({ ...c }));
    },
  };
  const renderer = {
    hoveredLinkRange: null as unknown,
    render(screen: typeof wasmTerm) {
      for (let y = 0; y < screen.rows; y++) screen.getLine(y)!.forEach((c, x) => this.renderCellText(c, x, y));
      if (log.writes.includes("boom")) throw new Error("boom");
    },
    renderCellText: (c: { codepoint: number }, x: number, y: number) => void log.drawn.push(`${String.fromCodePoint(c.codepoint)}${x},${y}`),
  };
  const term = { wasmTerm, renderer, viewportY: 0, write: (d: unknown) => void log.writes.push(d) };
  return { term, log, pool, fast: (hidden = false) => drawFast(term as unknown as DrawnTerminal, () => hidden) };
}

test("what is written is drawn at once, from one read of the screen, without its blanks", () => {
  const { term, log, fast } = terminal(["a b", "   ", " c "]);
  fast();
  term.write("x");
  expect(log).toEqual({ reads: 1, updates: 1, drawn: ["a0,0", "b2,0", "c1,2"], writes: ["x"] });
});

test("blanks with a line through or under them are still drawn, and so are links under the mouse", () => {
  const lined = terminal(["  "], 4);
  lined.fast();
  lined.term.write("x");
  expect(lined.log.drawn).toHaveLength(2);
  const link = terminal(["  "]);
  link.fast();
  link.term.renderer.hoveredLinkRange = {};
  link.term.write("x");
  expect(link.log.drawn).toHaveLength(2);
});

test("outside a draw, lines are copies as before, also after a draw that failed", () => {
  const { term, pool, fast } = terminal(["ab"]);
  fast();
  expect(() => term.write("boom")).toThrow("boom");
  const line = term.wasmTerm.getLine(0)!;
  expect(line[0]).toEqual(pool[0]!);
  expect(line[0]).not.toBe(pool[0]!);
});

test("a hidden page is not drawn, and a ghostty-web that looks different is left alone", () => {
  const { term, log, fast } = terminal(["a"]);
  fast(true);
  term.write("x");
  expect([log.writes, log.drawn]).toEqual([["x"], []]);
  const write = () => {};
  const other = { write, viewportY: 0 } as DrawnTerminal;
  drawFast(other);
  expect(other.write).toBe(write);
});

test("a background is filled only where it differs from the row's, and black is black", () => {
  const { term, pool, fast } = terminal(["abcd"]);
  const fills: unknown[] = [];
  const asked: number[] = [];
  const ctx = { fillStyle: "", fillRect: (...at: number[]) => void fills.push([ctx.fillStyle, ...at]) };
  const colours = [{ bg_r: 1, bg_g: 2, bg_b: 3 }, { bg_r: 0, bg_g: 0, bg_b: 0 }, { bg_r: 9, bg_g: 9, bg_b: 9 }, { fg_r: 0, fg_g: 0, fg_b: 0, bg_r: 1, bg_g: 2, bg_b: 3, flags: 16 }];
  pool.forEach((c, i) => Object.assign(c, { width: 1 }, colours[i]));
  Object.assign(term.renderer, {
    ctx, metrics: { width: 8, height: 16 }, theme: { background: "#010203" },
    renderCellBackground: (_: unknown, x: number) => void asked.push(x),
    renderCellText(c: unknown, x: number, y: number) {
      (this as unknown as { renderCellBackground(...a: unknown[]): void }).renderCellBackground(c, x, y);
    },
  });
  fast();
  term.write("x");
  expect(asked).toEqual([2]);
  expect(fills).toEqual([["#000000", 8, 0, 8, 16], ["#000000", 24, 0, 8, 16]]);
});
