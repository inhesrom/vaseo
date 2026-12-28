/**
 * Vim's keys inside a file: a cursor with a column, on top of what every split has. Files are
 * read-only here, so these move, select and copy. They come before the app's own keys: in a file, H is
 * the top of the screen.
 */
import type { VisualState } from "../stores/ui";
import { cursorPos, moveTextCursor, reveal, scrollSideways } from "./cursor";
import type { CommandCtx } from "./commands";
import type { KeyLike } from "./keys";
import { clearCount, countDigit, focusedMotions, typedCount, type Motions } from "./motions";
import { findChar, nextWord, paragraph, previousWord, textBefore, textBetween, wordAt, wordEnd, type Find, type Pos } from "./text-motions";
import { moveVisual } from "./visual";

/** Keys typed so far that wait for another: y, z, f, or yf. */
let waiting: { doc: string | undefined; keys: string[] } | null = null;
let lastFind: Find | null = null;

interface Target extends Pos {
  /** Where j and k try to stay; $ keeps to the ends of lines. */
  want?: number;
  /** With y, the character it lands on is copied too. */
  inclusive?: boolean;
  /** With y, whole lines are copied. */
  lines?: boolean;
}

const plain = (k: KeyLike) => !k.ctrl && !k.meta && !k.option;
/** The character a key types, with Shift applied. */
const typed = (k: KeyLike) => (plain(k) ? (k.sequence && [...k.sequence].length === 1 ? k.sequence : k.name === "space" ? " " : k.name.length === 1 ? (k.shift ? k.name.toUpperCase() : k.name) : "") : "");

/** Where a key moves to, or null when it is not a motion. */
export function textTarget(view: Motions, at: Pos, k: KeyLike, n: number, counted: boolean): Target | null {
  const { lines } = view.text!;
  const text = [...(lines[at.line] ?? "")];
  const last = Math.max(0, text.length - 1);
  const repeat = (step: (p: Pos) => Pos): Pos => {
    let p = at;
    for (let i = 0; i < n; i++) p = step(p);
    return p;
  };
  const box = view.box!()!;
  const bottom = Math.min(lines.length, box.scrollTop + box.viewport.height) - 1;
  const row = (line: number): Target => ({ line: Math.max(0, Math.min(lines.length - 1, line)), col: at.col, lines: true });
  if (k.name === "left") return { ...at, col: Math.max(0, at.col - n) };
  if (k.name === "right") return { ...at, col: Math.min(last, at.col + n) };
  if (k.name === "home") return { ...at, col: 0 };
  if (k.name === "end") return { ...at, col: last, want: Infinity, inclusive: true };
  switch (typed(k)) {
    case "h": return { ...at, col: Math.max(0, at.col - n) };
    case "l": return { ...at, col: Math.min(last, at.col + n), inclusive: at.col + n > last };
    case "0": return { ...at, col: 0 };
    case "^": return { ...at, col: Math.min(last, Math.max(0, text.findIndex((c) => !/\s/.test(c)))) };
    case "$": {
      const line = Math.min(lines.length - 1, at.line + n - 1);
      return { line, col: Math.max(0, [...lines[line]!].length - 1), want: Infinity, inclusive: true };
    }
    case "w":
    case "W": {
      const to = repeat((p) => nextWord(lines, p, typed(k) === "W"));
      return { ...to, inclusive: to.end };
    }
    case "b": return repeat((p) => previousWord(lines, p));
    case "B": return repeat((p) => previousWord(lines, p, true));
    case "e": return { ...repeat((p) => wordEnd(lines, p)), inclusive: true };
    case "E": return { ...repeat((p) => wordEnd(lines, p, true)), inclusive: true };
    case "}": return repeat((p) => ({ line: paragraph(lines, p.line, 1), col: 0 }));
    case "{": return repeat((p) => ({ line: paragraph(lines, p.line, -1), col: 0 }));
    case "H": return row(Math.min(bottom, box.scrollTop + (counted ? n - 1 : 0)));
    case "M": return row(Math.floor((box.scrollTop + bottom) / 2));
    case "L": return row(Math.max(box.scrollTop, bottom - (counted ? n - 1 : 0)));
    case ";": return lastFind ? found(lines, at, lastFind, n, true) : null;
    default: return null;
  }
}

function found(lines: string[], at: Pos, find: Find, n: number, again = false): Target | null {
  const col = findChar(lines[at.line] ?? "", at.col, find, n, again);
  return col === null ? null : { line: at.line, col, inclusive: find.key === "f" || find.key === "t" };
}

/** A key pressed while a file has the focus. True when it was one of vim's here. */
export function textKey(c: CommandCtx, k: KeyLike): boolean {
  const view = focusedMotions(c.ui.getState());
  const at = view.text && c.ui.getState().focus === "main" ? cursorPos(view) : null;
  if (!at) {
    waiting = null;
    return false;
  }
  const before = waiting?.doc === view.doc ? waiting!.keys : [];
  const counted = typedCount() > 0;
  const n = typedCount() || 1;
  const wait = (keys: string[]) => {
    waiting = { doc: view.doc, keys };
    c.ui.actions.setPendingKeys([...(counted ? [String(n)] : []), ...keys]);
    return true;
  };
  const done = () => {
    waiting = null;
    clearCount();
    c.ui.actions.setPendingKeys([]);
    return true;
  };
  const ch = typed(k);
  const { lines } = view.text!;
  const box = view.box!()!;

  if (before.length && k.name === "escape") return done();
  if (ch && /[0-9]/.test(ch) && (ch !== "0" || counted) && !/[fFtT]/.test(before.at(-1) ?? "")) {
    if (!before.length) return false; // the dispatcher counts
    countDigit(Number(ch));
    return wait(before);
  }

  const copying = before[0] === "y";
  const go = (to: Target | null) => {
    if (to && copying) copy(c, view, at, to);
    else if (to) moveTextCursor(view, to, to.want);
    return done();
  };

  const finding = before.at(-1);
  if (finding && /^[fFtT]$/.test(finding)) {
    if (!ch) return done();
    lastFind = { key: finding as Find["key"], char: ch };
    return go(found(lines, at, lastFind, n));
  }
  if (finding === "z") {
    const side = { l: 1, h: -1, L: view.text!.width() / 2, H: -view.text!.width() / 2 }[ch];
    if (side) {
      scrollSideways(view, Math.trunc(side) * n);
      return done();
    }
    const rows = box.viewport.height;
    const top = ch === "z" ? at.line - Math.floor(rows / 2) : ch === "t" ? at.line : ch === "b" ? at.line - rows + 1 : null;
    if (top !== null) box.scrollTo(Math.max(0, top));
    return done();
  }
  if (copying && ch === "y") return go({ line: Math.min(lines.length - 1, at.line + n - 1), col: at.col, lines: true });
  if (/^[fFtT]$/.test(ch)) return wait([...before, ch]);
  if (copying && (ch === "j" || ch === "k")) return go({ line: Math.max(0, Math.min(lines.length - 1, at.line + (ch === "j" ? n : -n))), col: at.col, lines: true });
  if (copying && ch === "G") return go({ line: (counted ? Math.min(n, lines.length) : lines.length) - 1, col: at.col, lines: true });
  if (!copying && (ch === "v" || ch === "V")) {
    c.ui.actions.setVisual({ anchor: at.line, cursor: at.line, anchorCol: at.col, col: at.col, want: at.col, chars: ch === "v" });
    return done();
  }

  if (k.shift && !copying && (k.name === "left" || k.name === "right")) {
    scrollSideways(view, Math.floor(view.text!.width() / 2) * (k.name === "right" ? n : -n));
    return done();
  }
  const to = textTarget(view, at, k, n, counted);
  if (to) return go(to);
  if (copying) return done();
  if (ch === "y" || ch === "z") return wait([ch]);
  if (ch === "*" || ch === "#") {
    const word = wordAt(lines[at.line] ?? "", at.col);
    if (word) c.ui.actions.setSearch({ query: word, at: view.find?.(word, ch === "*" ? 1 : -1) ?? null });
    return done();
  }
  if (k.ctrl && (k.name === "e" || k.name === "y")) {
    box.scrollBy(k.name === "e" ? n : -n);
    return done();
  }
  return false;
}

function copy(c: CommandCtx, view: Motions, at: Pos, to: Target) {
  const { lines } = view.text!;
  const [from, end] = to.line < at.line || (to.line === at.line && to.col < at.col) ? [to, at] : [at, to];
  const text = to.lines ? lines.slice(from.line, end.line + 1).join("\n") : to.inclusive ? textBetween(lines, from, end) : textBefore(lines, from, end);
  if (text) c.copy?.(text);
  if (from !== at) moveTextCursor(view, from);
}

/** A key while text in a file is selected: by character after v, by line after V. */
export function textVisualKey(c: CommandCtx, view: Motions, v: VisualState, k: KeyLike, n: number, counted: boolean) {
  const { lines } = view.text!;
  const set = c.ui.actions.setVisual;
  const at = { line: v.cursor, col: v.col ?? 0 };
  const anchor = { line: v.anchor, col: v.anchorCol ?? 0 };
  const leave = (to: Pos) => {
    waiting = null;
    set(null);
    moveTextCursor(view, to);
  };
  const ch = typed(k);
  const finding = waiting?.doc === view.doc ? waiting!.keys[0] : undefined;
  waiting = null;
  const move = (to: Target | null) => {
    if (!to) return;
    set({ ...v, cursor: to.line, col: to.col, want: to.want ?? to.col });
    reveal(view, to);
  };
  if (k.name === "escape") return leave(at);
  if (finding) {
    if (ch) lastFind = { key: finding as Find["key"], char: ch };
    return move(ch ? found(lines, at, lastFind!, n) : null);
  }
  if (ch === "v" || ch === "V") return v.chars === (ch === "v") ? leave(at) : set({ ...v, chars: ch === "v" });
  if (ch === "y" || k.name === "return") {
    const first = anchor.line < at.line || (anchor.line === at.line && anchor.col <= at.col) ? anchor : at;
    c.copy?.(v.chars ? textBetween(lines, anchor, at) : lines.slice(Math.min(v.anchor, v.cursor), Math.max(v.anchor, v.cursor) + 1).join("\n"));
    return leave(v.chars ? first : { line: first.line, col: at.col });
  }
  if (ch === "o") return set({ ...v, anchor: at.line, anchorCol: at.col, cursor: anchor.line, col: anchor.col, want: anchor.col });
  if (/^[fFtT]$/.test(ch)) return void (waiting = { doc: view.doc, keys: [ch] });
  let next: VisualState | null = v;
  for (let i = 0; next && i < n; i++) next = moveVisual(next, k, { lines: lines.length, rows: Math.max(1, view.box!()!.viewport.height) });
  if (next) {
    const line = counted && ch === "G" ? Math.min(lines.length, n) - 1 : next.cursor;
    const want = v.want ?? at.col;
    return move({ line, col: Math.max(0, Math.min(want, [...lines[line]!].length - 1)), want });
  }
  move(textTarget(view, at, k, n, counted));
}
