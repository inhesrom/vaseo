import type { Command } from "./commands";
import { keyLabel, keysOf } from "./keys";

const NAMED = new Set(["space", "return", "enter", "escape", "esc", "tab", "backspace", "delete", "up", "down", "left", "right", "home", "end", "pageup", "pagedown", ...Array.from({ length: 12 }, (_, i) => `f${i + 1}`)]);
const MODIFIERS = new Set(["ctrl", "alt", "meta", "shift"]);
/** Keys the views use themselves, which no command lists. */
const BUILT_IN: Record<string, string> = { j: "Move down", k: "Move up", G: "Bottom", "ctrl+d": "Half a page down", "ctrl+u": "Half a page up", "ctrl+c": "Quit or clear", "ctrl+\\": "Leave a terminal" };

export const OR = " or ";
export const writeKeys = (keys: string[]) => keys.join(OR);

/** Reads "space w v or ctrl+k". Returns a sentence when it makes no sense. */
export function readKeys(text: string): string[] | string {
  const specs: string[] = [];
  for (const part of text.trim().split(/\s+or\s+/)) {
    const keys: string[] = [];
    for (const raw of keysOf(part)) {
      const plus = raw.length > 1 && raw.endsWith("+");
      const pieces = (plus ? raw.slice(0, -1) : raw).split("+").filter((p, _i, all) => p || all.length === 1);
      const key = plus ? "+" : raw === "+" ? "+" : pieces.pop()!;
      const mods = (raw === "+" ? [] : pieces.filter(Boolean)).map((m) => m.toLowerCase());
      const bad = mods.find((m) => !MODIFIERS.has(m));
      if (bad) return `"${bad}" is not a modifier. Use ctrl, alt or shift.`;
      const named = key.toLowerCase();
      if ([...key].length !== 1 && !NAMED.has(named)) return `"${key}" is not a key.`;
      if (!keys.length && !mods.length && /^[0-9]$/.test(key)) return "A number is a count, as in 3gt, so it cannot start a shortcut.";
      // "Ctrl+K" means the K key, not Shift as well.
      keys.push([...mods, key.length === 1 && !mods.length ? key : named].join("+"));
    }
    if (keys.length) specs.push(keys.join(" "));
  }
  return [...new Set(specs)];
}

/** One takes the place of the other: the same keys, or the start of them. */
const clash = (a: string, b: string) => {
  const [x, y] = [keysOf(a), keysOf(b)];
  return x.slice(0, Math.min(x.length, y.length)).every((k, i) => k === y[i]);
};

export interface Conflict {
  key: string;
  /** The title of what else uses it. */
  with: string;
}

/**
 * What else answers to these keys. Some defaults share a key on purpose, because they apply at
 * different times; those pairs are not reported.
 */
export function conflictsOf(id: string, keys: string[], commands: Command[], defaults: Command[]): Conflict[] {
  const usual = (command: string, key: string) => defaults.find((c) => c.id === command)?.keys.includes(key);
  const out: Conflict[] = [];
  for (const key of keys) {
    const builtIn = BUILT_IN[keysOf(key)[0]!];
    if (builtIn && !usual(id, key)) out.push({ key, with: builtIn });
    for (const other of commands) {
      if (other.id === id) continue;
      const hit = other.keys.find((k) => clash(key, k));
      if (hit && !(usual(id, key) && usual(other.id, hit))) out.push({ key, with: other.title.replace(/…$/, "") });
    }
  }
  return out;
}

export const describeConflicts = (list: Conflict[]) =>
  list.length ? `${keyLabel(list[0]!.key)} is also "${list[0]!.with}"${list.length > 1 ? ` and ${list.length - 1} more` : ""}` : "";
