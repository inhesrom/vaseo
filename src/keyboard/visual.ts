/**
 * Visual mode: selects whole lines of what a split shows, and copies them. Lines are counted in
 * the content, not on the screen, so a selection can be taller than the split. The text comes
 * from the drawn screen, which is what you see: wrapped, and without the line numbers.
 */
import type { CliRenderer, ScrollBoxRenderable } from "@opentui/core";
import type { VisualState } from "../stores/ui";
import type { CommandCtx } from "./commands";
import type { KeyLike } from "./keys";
import { focusedMotions } from "./motions";

/** Lines of a view that hold content, and how many show at once. */
const extent = (box: ScrollBoxRenderable) => ({ lines: Math.max(1, box.scrollHeight), rows: Math.max(1, box.viewport.height) });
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

/** Removes what decorates a block of lines: bars, common indentation, and blank edges. */
export function cleanLines(lines: string[]): string {
  const bare = lines.map((l) => l.replace(/^(\s*)[┃│▌]/, "$1 ").trimEnd());
  while (bare.length && !bare[0]!.trim()) bare.shift();
  while (bare.length && !bare[bare.length - 1]!.trim()) bare.pop();
  const indent = Math.min(...bare.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length), 99);
  return bare.map((l) => l.slice(indent)).join("\n");
}

export function startVisual(c: CommandCtx) {
  const box = focusedMotions(c.ui.getState()).box?.();
  if (!box) return;
  const { lines, rows } = extent(box);
  const cursor = Math.min(lines, box.scrollTop + rows) - 1;
  c.ui.actions.setVisual({ anchor: cursor, cursor });
}

/** Everything Visual mode does with a key; it owns the keyboard until you copy or leave. */
export function visualKey(c: CommandCtx, k: KeyLike): boolean {
  const v = c.ui.getState().visual!;
  const { box: getBox, gutter = 0 } = focusedMotions(c.ui.getState());
  const box = getBox?.();
  if (!box || k.name === "escape" || (k.name === "v" && !k.ctrl)) {
    c.ui.actions.setVisual(null);
    return true;
  }
  if (k.name === "y" || k.name === "return") {
    void readLines(c.renderer, box, Math.min(v.anchor, v.cursor), Math.max(v.anchor, v.cursor), gutter).then((text) => {
      c.ui.actions.setVisual(null);
      if (text) c.copy?.(text);
    });
    return true;
  }
  const next = moveVisual(v, k, extent(box));
  if (!next) return true;
  const { rows } = extent(box);
  if (next.cursor < box.scrollTop) box.scrollTo(next.cursor);
  else if (next.cursor >= box.scrollTop + rows) box.scrollTo(next.cursor - rows + 1);
  c.ui.actions.setVisual(next);
  return true;
}

/** Reads content lines off the screen, scrolling through them when they do not all fit. */
async function readLines(renderer: CliRenderer | undefined, box: ScrollBoxRenderable, from: number, to: number, gutter: number): Promise<string> {
  if (!renderer) return "";
  const { rows } = extent(box);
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
