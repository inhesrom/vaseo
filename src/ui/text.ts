// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
/**
 * Truncates to `width` terminal cells with an ellipsis (ASCII/BMP approximation).
 * Newlines/tabs become spaces; runs of spaces are kept so indentation survives.
 */
export function truncate(s: string, width: number): string {
  if (width <= 0) return "";
  const chars = [...s.replace(/[\r\n\t]+/g, " ")];
  if (chars.length <= width) return chars.join("");
  if (width === 1) return "…";
  return chars.slice(0, width - 1).join("") + "…";
}

export function padEnd(s: string, width: number): string {
  const len = [...s].length;
  return len >= width ? s : s + " ".repeat(width - len);
}

const WIDE = /[\p{Emoji_Presentation}\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u;
/** Columns a character takes on screen. A tab is drawn as two spaces. */
export const cellsOf = (ch: string) => (/[\p{M}\u200d\ufe0f]/u.test(ch) ? 0 : ch === "\t" || WIDE.test(ch) ? 2 : 1);
/** Where a character starts and how wide it is, in cells. */
export function cellSpan(line: string, col: number): { from: number; width: number } {
  let from = 0;
  let i = 0;
  for (const ch of line) {
    if (i++ === col) return { from, width: Math.max(1, cellsOf(ch)) };
    from += cellsOf(ch);
  }
  return { from, width: 1 };
}
/** The character drawn at a cell; past the end, the last one. */
export function colAtCell(line: string, cell: number): number {
  let end = 0;
  let col = 0;
  for (const ch of line) {
    end += cellsOf(ch);
    if (cell < end) return col;
    col++;
  }
  return Math.max(0, col - 1);
}
