/**
 * Visual mode: selects whole lines of what a split shows, and copies them. Lines are counted in
 * the content, not on the screen, so a selection can be taller than the split. The text comes
 * from the drawn screen, which is what you see: wrapped, and without the line numbers.
 */
import type { CliRenderer, ScrollBoxRenderable } from "@opentui/core";
import type { VisualState } from "../stores/ui";
import type { CommandCtx } from "./commands";
import type { KeyLike } from "./keys";
import { cursorLine, lastLine, moveCursorTo } from "./cursor";
import { clearCount, countDigit, focusedMotions, typedCount, type Motions } from "./motions";
import { textVisualKey } from "./text-keys";

/** The button at the end of a code block's first line (see Markdown.tsx). */
const COPY_BUTTON = /(^|\s)(⧉ copy|✓ copied)$/;

/** Lines of a view that hold content, and how many show at once. */
const extent = (view: Motions) => ({ lines: lastLine(view) + 1, rows: Math.max(1, view.box!()!.viewport.height) });
const clamp = (n: number, max: number) => Math.max(0, Math.min(max, n));

/** Moves the end of a selection. Pure, for tests. */
export function moveVisual(v: VisualState, k: Pick<KeyLike, "name" | "ctrl" | "shift">, size: { lines: number; rows: number }): VisualState | null {
  const last = size.lines - 1;
  const half = Math.max(1, Math.floor(size.rows / 2));
  const to = (cursor: number) => ({ ...v, cursor: clamp(cursor, last) });
  if (k.name === "j" || k.name === "down") return to(v.cursor + 1);
  if (k.name === "k" || k.name === "up") return to(v.cursor - 1);
  if (k.ctrl && k.name === "d") return to(v.cursor + half);
  if (k.ctrl && k.name === "u") return to(v.cursor - half);
  if (k.name === "pagedown") return to(v.cursor + size.rows);
  if (k.name === "pageup") return to(v.cursor - size.rows);
  if (k.name === "g") return to(k.shift ? last : 0);
  if (k.name === "o") return { anchor: v.cursor, cursor: v.anchor };
  return null;
}

/** Removes what decorates a block of lines: bars, copy buttons, common indentation, and blank edges. */
export function cleanLines(lines: string[]): string {
  const bare = lines.map((l) => l.replace(/^(\s*)[┃│▌]/, "$1 ").trimEnd().replace(COPY_BUTTON, "").trimEnd());
  while (bare.length && !bare[0]!.trim()) bare.shift();
  while (bare.length && !bare[bare.length - 1]!.trim()) bare.pop();
  const indent = Math.min(...bare.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length), 99);
  return bare.map((l) => l.slice(indent)).join("\n");
}

export function startVisual(c: CommandCtx) {
  const cursor = cursorLine(focusedMotions(c.ui.getState()));
  if (cursor === null) return;
  c.ui.actions.setVisual({ anchor: cursor, cursor });
}

/** Everything Visual mode does with a key; it owns the keyboard until you copy or leave. */
export function visualKey(c: CommandCtx, k: KeyLike): boolean {
  const v = c.ui.getState().visual!;
  const view = focusedMotions(c.ui.getState());
  const { box: getBox, gutter = 0 } = view;
  const box = getBox?.();
  // A count, as in 5j. A 0 of its own goes to the start of the line.
  if (/^[0-9]$/.test(k.name) && !k.ctrl && !k.meta && !k.option && countDigit(Number(k.name))) return true;
  const counted = typedCount() > 0;
  const n = typedCount() || 1;
  clearCount();
  if (box && view.text) {
    textVisualKey(c, view, v, k, n, counted);
    return true;
  }
  if (!box || k.name === "escape" || (k.name === "v" && !k.ctrl)) {
    c.ui.actions.setVisual(null);
    moveCursorTo(view, v.cursor);
    return true;
  }
  if (k.name === "y" || k.name === "return") {
    void readLines(c.renderer, box, Math.min(v.anchor, v.cursor), Math.max(v.anchor, v.cursor), gutter).then((text) => {
      c.ui.actions.setVisual(null);
      moveCursorTo(view, Math.min(v.anchor, v.cursor)); // where vim leaves it
      if (text) c.copy?.(text);
    });
    return true;
  }
  let next: VisualState | null = v;
  for (let i = 0; next && i < n; i++) next = moveVisual(next, k, extent(view));
  if (!next) return true;
  const { rows } = extent(view);
  if (next.cursor < box.scrollTop) box.scrollTo(next.cursor);
  else if (next.cursor >= box.scrollTop + rows) box.scrollTo(next.cursor - rows + 1);
  c.ui.actions.setVisual(next);
  return true;
}

/** Reads content lines off the screen, scrolling through them when they do not all fit. */
async function readLines(renderer: CliRenderer | undefined, box: ScrollBoxRenderable, from: number, to: number, gutter: number): Promise<string> {
  if (!renderer) return "";
  const rows = Math.max(1, box.viewport.height);
  const before = box.scrollTop;
  const out: string[] = [];
  for (let line = from; line <= to; ) {
    if (line < box.scrollTop || line >= box.scrollTop + rows || (to >= box.scrollTop + rows && line > box.scrollTop)) box.scrollTo(line);
    renderer.requestRender();
    await renderer.idle();
    const screen = renderer.currentRenderBuffer.getSpanLines();
    const top = box.scrollTop;
    const end = Math.min(to, top + rows - 1);
    if (end < line) break;
    for (; line <= end; line++) {
      const row = screen[box.viewport.y + line - top];
      out.push(row ? sliceCells(row.spans, box.viewport.x + gutter, box.viewport.x + box.viewport.width - 1) : "");
    }
  }
  box.scrollTo(before);
  return cleanLines(out);
}

/** Text between two screen columns; a wide character counts as the cells it covers. */
function sliceCells(spans: { text: string; width: number }[], from: number, to: number): string {
  let x = 0;
  let out = "";
  for (const s of spans) {
    const chars = [...s.text];
    const cell = chars.length ? s.width / chars.length : 1;
    for (const ch of chars) {
      if (x >= from && x < to) out += ch;
      x += cell;
    }
  }
  return out;
}
