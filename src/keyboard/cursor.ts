/**
 * The cursor line of what a split shows, as in vim: j and k move it, and the view follows. Lines are
 * counted in the content. The view can also move by itself (the wheel, a growing conversation), so
 * the cursor is brought up to date whenever it is read or drawn.
 */
import type { Renderable, ScrollBoxRenderable } from "@opentui/core";
import type { Motions } from "./motions";

interface Cursor {
  doc: string | undefined;
  line: number;
  /** The block the line is in and how far down, so the cursor stays on its text when blocks above change size. */
  block: Renderable | null;
  offset: number;
  height: number;
  /** Where the view was when last looked at, to notice that something else moved it. */
  top: number;
  /** On the last line of a conversation, and staying there as it grows. */
  follow: boolean;
  /** Lets go of the block that is being held in place. */
  release: (() => void) | null;
}

const cursors = new WeakMap<ScrollBoxRenderable, Cursor>();
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

const boxOf = (m: Motions) => {
  const box = m.box?.();
  return box && !box.isDestroyed ? box : null;
};
const topOf = (box: ScrollBoxRenderable, block: Renderable) => block.y - box.content.y;

/** The last line that holds something; a short text does not fill its box. */
export function lastLine(m: Motions): number {
  const block = boxOf(m)?.getChildren().at(-1);
  return block ? Math.max(0, topOf(boxOf(m)!, block) + block.height - 1 - (m.foot ?? 0)) : 0;
}

function put(box: ScrollBoxRenderable, c: Cursor, line: number) {
  c.line = line;
  c.block = box.getChildren().findLast((b) => topOf(box, b) <= line) ?? null;
  c.offset = c.block ? line - topOf(box, c.block) : 0;
  c.height = c.block?.height ?? 0;
}

/** Where the cursor's text is now. */
function keptLine(box: ScrollBoxRenderable, { block, offset, height, line }: Cursor): number {
  if (!block || block.isDestroyed || !block.parent) return line;
  // The empty line after a block counts as its own, unless the block got shorter.
  return topOf(box, block) + (block.height < height ? Math.min(offset, Math.max(0, block.height - 1)) : offset);
}

/** Lets go of a held block and goes to the end, but not now: this can run while the screen is being drawn. */
function settle(box: ScrollBoxRenderable, c: Cursor, toEnd: boolean) {
  const { release } = c;
  c.release = null;
  queueMicrotask(() => {
    if (box.isDestroyed) return;
    release?.();
    if (toEnd) box.scrollTo(box.scrollHeight);
  });
}

function sync(m: Motions, box: ScrollBoxRenderable): Cursor {
  const last = lastLine(m);
  const top = box.scrollTop;
  const rows = Math.max(1, box.viewport.height);
  let c = cursors.get(box);
  if (!c || c.doc !== m.doc) {
    // Another conversation in the same box starts at its end, wherever the last one was left.
    if (c) settle(box, c, !!m.tail);
    c = { doc: m.doc, line: 0, block: null, offset: 0, height: 0, top, follow: !!m.tail, release: null };
    cursors.set(box, c);
    put(box, c, m.tail ? last : 0);
  }
  if (top !== c.top) {
    const atEnd = top >= box.scrollHeight - rows;
    // Scrolled back down to the end: follow the conversation again.
    if (m.tail && atEnd && top > c.top && !c.follow) {
      c.follow = true;
      if (c.release) settle(box, c, true);
    } else if (c.follow && !atEnd && top < c.top) c.follow = false;
    c.top = top;
  }
  const kept = keptLine(box, c);
  const line = c.follow ? last : Math.min(last, clamp(kept, top, top + rows - 1));
  if (line !== c.line || line !== kept) put(box, c, line);
  return c;
}

/** The line the cursor is on, or null where there is nothing to move through. */
export function cursorLine(m: Motions): number | null {
  const box = boxOf(m);
  return box ? sync(m, box).line : null;
}

/** Puts the cursor on a line. The view moves only as far as needed, unless `top` says where it goes. */
export function moveCursorTo(m: Motions, to: number, top?: number) {
  const box = boxOf(m);
  if (!box) return;
  const c = sync(m, box);
  const last = lastLine(m);
  const rows = Math.max(1, box.viewport.height);
  const line = clamp(to, 0, last);
  c.release?.();
  c.release = null;
  c.follow = !!m.tail && line === last;
  if (c.follow) box.scrollTo(box.scrollHeight);
  else {
    if (top !== undefined) box.scrollTo(clamp(top, line - rows + 1, line));
    else if (line < box.scrollTop) box.scrollTo(line);
    else if (line >= box.scrollTop + rows) box.scrollTo(line - rows + 1);
  }
  put(box, c, line);
  // Off the last line you are reading: new text must not push it away.
  if (m.tail && !c.follow && c.block) c.release = box.anchor(c.block);
  c.top = box.scrollTop;
  box.requestRender();
}

/** Goes to a line by number; one that is out of view lands in the middle. */
export function jumpToLine(m: Motions, line: number) {
  const box = boxOf(m);
  if (!box) return;
  const rows = box.viewport.height;
  const inView = line >= box.scrollTop && line < box.scrollTop + rows;
  moveCursorTo(m, line, inView ? undefined : line - Math.floor(rows / 2));
}
