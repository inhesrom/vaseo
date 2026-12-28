/**
 * What the focused split can do with vim's motions. A view registers itself while it is on
 * screen; the dispatcher calls whichever view the focus is on.
 */
import type { ScrollBoxRenderable } from "@opentui/core";
import { useContext, useEffect, useRef } from "react";
import { layoutOf, viewKey, type UiState } from "../stores/ui";
import { LeafContext } from "../ui/workspace/leaf-context";

export interface Motions {
  /** The scrolling area, for Visual mode. */
  box?: () => ScrollBoxRenderable | null;
  /** What is shown; the cursor starts over when it changes. */
  doc?: string;
  /** A conversation: the cursor starts on the last line and stays there as it grows. */
  tail?: boolean;
  /** Empty lines after the content. */
  foot?: number;
  /** Columns at the left that are not content (line numbers), left out when copying. */
  gutter?: number;
  /** A plain text, one line per row, which gives the cursor a column. */
  text?: {
    lines: string[];
    /** Scrolls sideways to a cell when given one. Returns where it is. */
    pan: (to?: number) => number;
    /** Columns that fit. */
    width: () => number;
  };
  /** Next or previous change in a diff. */
  hunk?: (delta: number) => void;
  /** Next or previous changed file. */
  file?: (delta: number) => void;
  /** Next or previous message of yours in a conversation. */
  message?: (delta: number) => void;
  /** Goes to the next match after the last one (or from the top for a new query). Returns "3/12", or null for none. */
  find?: (query: string, delta: number) => string | null;
}

const views = new Map<string, () => Motions>();

export function useMotions(motions: Motions) {
  const leaf = useContext(LeafContext);
  const latest = useRef(motions);
  latest.current = motions;
  const id = leaf?.leafId ?? "alone";
  useEffect(() => {
    const get = () => latest.current;
    views.set(id, get);
    return () => {
      if (views.get(id) === get) views.delete(id);
    };
  }, [id]);
}

export function focusedMotions(s: UiState): Motions {
  const key = viewKey(s);
  const id = key ? layoutOf(s, key).focus : "alone";
  return (views.get(id) ?? views.get("alone"))?.() ?? {};
}

// ── Counts ───────────────────────────────────────────────────────────────────

let typed = 0;
let active = 0;
/** Adds a digit to the count being typed; false for a leading zero. */
export function countDigit(d: number): boolean {
  if (d === 0 && typed === 0) return false;
  typed = Math.min(9999, typed * 10 + d);
  return true;
}
/** Makes the typed count apply to the key being handled now. */
export const armCount = () => {
  active = typed;
  typed = 0;
};
export const holdCount = () => {
  typed = active;
};
export const typedCount = () => typed;
/** The count in front of this key, or `fallback`. */
export const count = (fallback = 1) => active || fallback;
export const hasCount = () => active > 0;
export const clearCount = () => {
  typed = active = 0;
};

// ── Lists ────────────────────────────────────────────────────────────────────

/** Where vim's keys go in a list from row `at`, or null when the key is not one of them. */
export function listMove(k: { name: string; ctrl?: boolean; shift?: boolean }, at: number, last: number, page: number, n = count(), counted = hasCount()): number | null {
  const half = Math.max(1, Math.floor(page / 2));
  const to =
    k.name === "down" || (k.name === "j" && !k.ctrl) ? at + n
    : k.name === "up" || (k.name === "k" && !k.ctrl) ? at - n
    : k.ctrl && k.name === "d" ? at + half
    : k.ctrl && k.name === "u" ? at - half
    : k.name === "pagedown" || (k.ctrl && k.name === "f") ? at + Math.max(1, page - 1)
    : k.name === "pageup" || (k.ctrl && k.name === "b") ? at - Math.max(1, page - 1)
    : k.name === "home" || (k.name === "g" && !k.shift && !k.ctrl) ? (counted ? n - 1 : 0)
    : k.name === "end" ? last
    : k.name === "g" && k.shift ? (counted ? n - 1 : last)
    : null;
  return to === null ? null : Math.max(0, Math.min(last, to));
}

let inDialog = 0;
/** The count for a key in a dialog, which gets its keys before the dispatcher counts; null while it is being typed. */
export function dialogCount(k: { name: string; ctrl?: boolean; meta?: boolean }): number | null {
  if (/^[0-9]$/.test(k.name) && !k.ctrl && !k.meta && (inDialog || k.name !== "0")) {
    inDialog = Math.min(9999, inDialog * 10 + Number(k.name));
    return null;
  }
  const n = inDialog || 1;
  inDialog = 0;
  return n;
}
/** One step goes round from the last row to the first; a count stops at the end. */
export const stepBy = (at: number, n: number, length: number) => (Math.abs(n) === 1 ? (at + n + length) % length : Math.max(0, Math.min(length - 1, at + n)));
