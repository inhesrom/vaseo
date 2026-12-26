import type { ScrollBoxRenderable } from "@opentui/core";
import { count as typedCount, hasCount } from "../../keyboard/motions";

interface Key {
  name: string;
  ctrl?: boolean;
  shift?: boolean;
}

/** Vim's scrolling keys on a scroll box; a typed count repeats line moves, and 20G goes to line 20. True when the key was one of them. */
export function scrollKeys(k: Key, sb: ScrollBoxRenderable, height: number, count = typedCount()): boolean {
  const page = Math.max(1, height - 2);
  const to =
    k.name === "j" || k.name === "down" ? () => sb.scrollBy(count)
    : k.name === "k" || k.name === "up" ? () => sb.scrollBy(-count)
    : k.ctrl && k.name === "d" ? () => sb.scrollBy(Math.floor(page / 2))
    : k.ctrl && k.name === "u" ? () => sb.scrollBy(-Math.floor(page / 2))
    : k.name === "pagedown" || (k.ctrl && k.name === "f") ? () => sb.scrollBy(page)
    : k.name === "pageup" || (k.ctrl && k.name === "b") ? () => sb.scrollBy(-page)
    : (k.name === "g" && k.shift) || k.name === "end" ? () => sb.scrollTo(hasCount() && k.name === "g" ? count - 1 : sb.scrollHeight)
    : k.name === "g" || k.name === "home" ? () => sb.scrollTo(0)
    : null;
  to?.();
  return !!to;
}
