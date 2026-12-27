import { jumpToLine, cursorLine, lastLine, moveCursorTo } from "../../keyboard/cursor";
import { count as typedCount, hasCount, type Motions } from "../../keyboard/motions";

interface Key {
  name: string;
  ctrl?: boolean;
  shift?: boolean;
}

/** Vim's keys for moving the cursor line; a typed count repeats line moves, and 20G goes to line 20. True when the key was one of them. */
export function scrollKeys(k: Key, view: Motions, height: number, count = typedCount()): boolean {
  const line = cursorLine(view);
  if (line === null) return false;
  const page = Math.max(1, height - 2);
  const by = (n: number) => () => moveCursorTo(view, line + n);
  /** Moves the view along with the cursor. */
  const pageBy = (n: number) => () => moveCursorTo(view, line + n, view.box!()!.scrollTop + n);
  const half = Math.max(1, Math.floor(page / 2));
  const to =
    k.name === "j" || k.name === "down" ? by(count)
    : k.name === "k" || k.name === "up" ? by(-count)
    : k.ctrl && k.name === "d" ? pageBy(half)
    : k.ctrl && k.name === "u" ? pageBy(-half)
    : k.name === "pagedown" || (k.ctrl && k.name === "f") ? pageBy(page)
    : k.name === "pageup" || (k.ctrl && k.name === "b") ? pageBy(-page)
    : (k.name === "g" && k.shift) || k.name === "end" ? () => (hasCount() && k.name === "g" ? jumpToLine(view, count - 1) : moveCursorTo(view, lastLine(view)))
    : k.name === "g" || k.name === "home" ? () => moveCursorTo(view, 0)
    : null;
  to?.();
  return !!to;
}
