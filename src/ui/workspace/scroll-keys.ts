import type { ScrollBoxRenderable } from "@opentui/core";

interface Key {
  name: string;
  ctrl?: boolean;
  shift?: boolean;
}

/** Vim's scrolling keys on a scroll box; `count` repeats line moves. True when the key was one of them. */
export function scrollKeys(k: Key, sb: ScrollBoxRenderable, height: number, count = 1): boolean {
  const page = Math.max(1, height - 2);
  const to =
    k.name === "j" || k.name === "down" ? () => sb.scrollBy(count)
    : k.name === "k" || k.name === "up" ? () => sb.scrollBy(-count)
    : k.ctrl && k.name === "d" ? () => sb.scrollBy(Math.floor(page / 2))
    : k.ctrl && k.name === "u" ? () => sb.scrollBy(-Math.floor(page / 2))
    : k.name === "pagedown" || (k.name === "space" && !k.ctrl) || (k.ctrl && k.name === "f") ? () => sb.scrollBy(page)
    : k.name === "pageup" || (k.ctrl && k.name === "b") ? () => sb.scrollBy(-page)
    : (k.name === "g" && k.shift) || k.name === "end" ? () => sb.scrollTo(sb.scrollHeight)
    : k.name === "g" || k.name === "home" ? () => sb.scrollTo(0)
    : null;
  to?.();
  return !!to;
}
