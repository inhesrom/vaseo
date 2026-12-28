import type { MutableRefObject } from "react";
import { cursorPos, moveCursorTo, moveTextCursor } from "../../keyboard/cursor";
import type { Motions } from "../../keyboard/motions";

/** Lines containing the text. Lower case finds any case; a capital makes it exact, like vim's smartcase. */
export function matchingLines(lines: string[], query: string): number[] {
  const exact = query !== query.toLowerCase();
  const q = exact ? query : query.toLowerCase();
  return lines.flatMap((l, i) => ((exact ? l : l.toLowerCase()).includes(q) ? [i] : []));
}

/** Moves the cursor to the next matching line after the last one, wrapping around. Returns "2/7", or null. */
export function findLine(lines: string[], query: string, delta: number, last: MutableRefObject<number>, view: Motions, /** The row each line starts on, where lines wrap. */ rows?: number[]): string | null {
  const hits = matchingLines(lines, query);
  const box = view.box?.();
  if (!hits.length || !box) return null;
  const from = last.current;
  let i = delta > 0 ? hits.findIndex((h) => h > from) : hits.findLastIndex((h) => h < from);
  if (i < 0) i = delta > 0 ? 0 : hits.length - 1;
  last.current = hits[i]!;
  const row = rows?.[hits[i]!] ?? hits[i]!;
  moveCursorTo(view, row, row - Math.floor(box.viewport.height / 3));
  return `${i + 1}/${hits.length}`;
}

/** The same in a text with columns: every match counts, and the search goes on from the cursor, as in vim. */
export function findInText(view: Motions, query: string, delta: number): string | null {
  const at = cursorPos(view);
  if (!at || !query) return null;
  const exact = query !== query.toLowerCase();
  const { lines } = view.text!;
  const hits = lines.flatMap((text, line) => {
    const hay = exact ? text : text.toLowerCase();
    const cols: { line: number; col: number }[] = [];
    for (let i = hay.indexOf(query); i >= 0; i = hay.indexOf(query, i + query.length)) cols.push({ line, col: [...hay.slice(0, i)].length });
    return cols;
  });
  if (!hits.length) return null;
  const order = (h: { line: number; col: number }) => h.line - at.line || h.col - at.col;
  let i = delta > 0 ? hits.findIndex((h) => order(h) > 0) : hits.findLastIndex((h) => order(h) < 0);
  if (i < 0) i = delta > 0 ? 0 : hits.length - 1;
  const box = view.box!()!;
  const inView = hits[i]!.line >= box.scrollTop && hits[i]!.line < box.scrollTop + box.viewport.height;
  moveTextCursor(view, hits[i]!);
  if (!inView) moveCursorTo(view, hits[i]!.line, hits[i]!.line - Math.floor(box.viewport.height / 3));
  return `${i + 1}/${hits.length}`;
}
