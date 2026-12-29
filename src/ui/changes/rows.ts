/**
 * Where every line of a diff goes, without drawing it: long lines wrap, so a line can take several
 * rows. The view draws only the rows near the screen, whatever the size of the diff.
 */
import type { DiffHunk, DiffLine, DiffToken } from "../../paseo/changes";
import { numberedLines } from "./model";
import { cleanCode, lineTokens, wrapTokens } from "./syntax";

export type DiffItem = { hunk: DiffHunk } | { hunk?: undefined; line: DiffLine; no: number };

export interface DiffRows {
  items: DiffItem[];
  /** The row each item starts on, and the number of rows after the last one. */
  starts: number[];
  total: number;
  /** The rows of the hunk headers, for jumping between changes. */
  changes: number[];
  /** Every line's text and row, for searching. */
  texts: string[];
  at: number[];
}

const PLAIN = /^[\x20-\x7e]*$/;

/** Counts rows without breaking the line up where one look is enough; a large diff has very many short lines. */
function rowsOf(content: string, width: number): number {
  const text = cleanCode(content);
  return text.length <= width && PLAIN.test(text) ? 1 : wrapTokens([{ text, style: null }], width).length;
}

export function layoutRows(hunks: DiffHunk[], width: number): DiffRows {
  const out: DiffRows = { items: [], starts: [], total: 0, changes: [], texts: [], at: [] };
  for (const hunk of hunks) {
    out.items.push({ hunk });
    out.starts.push(out.total);
    out.changes.push(out.total++);
    for (const { line, no } of numberedLines(hunk)) {
      out.items.push({ line, no });
      out.starts.push(out.total);
      out.texts.push(line.content);
      out.at.push(out.total);
      out.total += rowsOf(line.content, width);
    }
  }
  return out;
}

/** The items on rows `from` up to `to`, as indexes: the first, and the one after the last. */
export function itemsBetween({ starts }: Pick<DiffRows, "starts">, from: number, to: number): [number, number] {
  /** The first item that starts at or after a row. */
  const after = (row: number) => {
    let [lo, hi] = [0, starts.length];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (starts[mid]! < row) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  // The one before may reach into the first row.
  return [Math.max(0, after(from + 1) - 1), after(to)];
}

/** A line as it is drawn: its rows, and whether the daemon coloured it. */
export function drawnLine(line: DiffLine, width: number): { rows: DiffToken[][]; coloured: boolean } {
  const tokens = line.tokens ? lineTokens(line.tokens, line.content) : null;
  return { rows: wrapTokens(tokens ?? [{ text: cleanCode(line.content), style: null }], width), coloured: !!tokens };
}
