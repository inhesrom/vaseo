import type { ScrollBoxRenderable } from "@opentui/core";
import type { MutableRefObject } from "react";

/** Lines containing the text. Lower case finds any case; a capital makes it exact, like vim's smartcase. */
export function matchingLines(lines: string[], query: string): number[] {
  const exact = query !== query.toLowerCase();
  const q = exact ? query : query.toLowerCase();
  return lines.flatMap((l, i) => ((exact ? l : l.toLowerCase()).includes(q) ? [i] : []));
}

/** Scrolls to the next matching line after the last one, wrapping around. Returns "2/7", or null. */
export function findLine(lines: string[], query: string, delta: number, last: MutableRefObject<number>, box: ScrollBoxRenderable | null): string | null {
  const hits = matchingLines(lines, query);
  if (!hits.length || !box) return null;
  const from = last.current;
  let i = delta > 0 ? hits.findIndex((h) => h > from) : hits.findLastIndex((h) => h < from);
  if (i < 0) i = delta > 0 ? 0 : hits.length - 1;
  last.current = hits[i]!;
  box.scrollTo(Math.max(0, hits[i]! - Math.floor(box.viewport.height / 3)));
  return `${i + 1}/${hits.length}`;
}
