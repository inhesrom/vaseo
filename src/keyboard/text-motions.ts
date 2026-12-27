/** Where vim's keys go in a text. Pure: lines in, position out. Columns count characters, not cells. */
export interface Pos {
  line: number;
  col: number;
  /** There was no next word: this is the end of the text. */
  end?: boolean;
}

/** 0 blank, 1 word, 2 punctuation; for W, B and E anything that is not blank is one kind. */
const kind = (ch: string | undefined, big: boolean) => (ch === undefined || /\s/.test(ch) ? 0 : big || /[\p{L}\p{N}_]/u.test(ch) ? 1 : 2);

const chars = (lines: string[], line: number) => [...(lines[line] ?? "")];

export function nextWord(lines: string[], { line, col }: Pos, big = false): Pos {
  let text = chars(lines, line);
  const from = kind(text[col], big);
  if (from) while (kind(text[col], big) === from) col++;
  for (;;) {
    while (col < text.length && !kind(text[col], big)) col++;
    if (col < text.length) return { line, col };
    if (line >= lines.length - 1) return { line, col: Math.max(0, text.length - 1), end: true };
    text = chars(lines, ++line);
    col = 0;
    if (!text.length) return { line, col }; // an empty line is a word of its own
  }
}

export function wordEnd(lines: string[], { line, col }: Pos, big = false): Pos {
  let text = chars(lines, line);
  col++;
  for (;;) {
    while (col < text.length && !kind(text[col], big)) col++;
    if (col < text.length) break;
    if (line >= lines.length - 1) return { line, col: Math.max(0, text.length - 1) };
    text = chars(lines, ++line);
    col = 0;
  }
  const at = kind(text[col], big);
  while (kind(text[col + 1], big) === at) col++;
  return { line, col };
}

export function previousWord(lines: string[], { line, col }: Pos, big = false): Pos {
  let text = chars(lines, line);
  col--;
  for (;;) {
    while (col >= 0 && !kind(text[col], big)) col--;
    if (col >= 0) break;
    if (line <= 0) return { line: 0, col: 0 };
    text = chars(lines, --line);
    if (!text.length) return { line, col: 0 };
    col = text.length - 1;
  }
  const at = kind(text[col], big);
  while (col > 0 && kind(text[col - 1], big) === at) col--;
  return { line, col };
}

/** The empty line that ends the paragraph, as with { and }. */
export function paragraph(lines: string[], line: number, delta: 1 | -1): number {
  const blank = (i: number) => !lines[i]?.length;
  while (line > 0 && line < lines.length - 1 && blank(line)) line += delta;
  line += line + delta >= 0 && line + delta < lines.length ? delta : 0;
  while (line > 0 && line < lines.length - 1 && !blank(line)) line += delta;
  return line;
}

export interface Find {
  /** f and t look forward, F and T back; t and T stop just before it. */
  key: "f" | "F" | "t" | "T";
  char: string;
}

/** Column of the nth such character in the line, or null. `again`: a repeated t must not stay where it is. */
export function findChar(text: string, col: number, { key, char }: Find, n: number, again = false): number | null {
  const all = [...text];
  const step = key === "f" || key === "t" ? 1 : -1;
  const short = key === "t" || key === "T" ? step : 0;
  let at = again ? col + short : col;
  for (let i = 0; i < n; i++) {
    do at += step;
    while (at >= 0 && at < all.length && all[at] !== char);
    if (at < 0 || at >= all.length) return null;
  }
  return at - short;
}

/** The word under the cursor, or the next one in the line. */
export function wordAt(text: string, col: number): string | null {
  const all = [...text];
  let from = col;
  while (from < all.length && kind(all[from], false) !== 1) from++;
  if (from >= all.length) return null;
  let to = from;
  while (from > 0 && kind(all[from - 1], false) === 1) from--;
  while (kind(all[to + 1], false) === 1) to++;
  return all.slice(from, to + 1).join("");
}

/** The text from one position to another, both included. */
export function textBetween(lines: string[], a: Pos, b: Pos): string {
  const [from, to] = a.line < b.line || (a.line === b.line && a.col <= b.col) ? [a, b] : [b, a];
  if (from.line === to.line) return chars(lines, from.line).slice(from.col, to.col + 1).join("");
  return [chars(lines, from.line).slice(from.col).join(""), ...lines.slice(from.line + 1, to.line), chars(lines, to.line).slice(0, to.col + 1).join("")].join("\n");
}

/** What y copies when a motion stops before the character it lands on. */
export function textBefore(lines: string[], from: Pos, end: Pos): string {
  if (from.line === end.line) return chars(lines, from.line).slice(from.col, end.col).join("");
  // Landing at the start of a line's text takes only the lines above it.
  const start = /^\s*/.exec(lines[end.line] ?? "")![0].length;
  return end.col <= start ? textBetween(lines, from, { line: end.line - 1, col: Infinity }) : textBetween(lines, from, { line: end.line, col: end.col - 1 });
}
