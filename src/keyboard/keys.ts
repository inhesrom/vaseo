// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
/** Key spec matching: "ctrl+k", "shift+tab", "?", "q", "G" (= shift+g), "ctrl+,", and sequences: "space w v", "g t". */
export interface KeyLike {
  name: string;
  ctrl: boolean;
  meta: boolean;
  option?: boolean;
  shift: boolean;
  sequence?: string;
}

/** The keys of a spec, in the order they are pressed. */
export const keysOf = (spec: string): string[] => spec.trim().split(/\s+/).filter(Boolean);
export const isSequence = (spec: string) => keysOf(spec).length > 1;

export function matchKey(k: KeyLike, spec: string): boolean {
  if (isSequence(spec)) return false;
  const parts = spec.split("+");
  let key = parts.pop()!;
  if (key === "" && spec.endsWith("+")) {
    key = "+"; // "ctrl++", or "+" alone
    if (parts[parts.length - 1] === "") parts.pop();
  }
  const mods = new Set(parts.map((p) => p.toLowerCase()));
  const alt = !!(k.meta || k.option);
  if (mods.has("ctrl") !== !!k.ctrl) return false;
  if ((mods.has("alt") || mods.has("meta")) !== alt) return false;

  // Single printable symbol ("?", ",", "[", "`"): compare the produced character; shift is implied.
  if (key.length === 1 && !/[a-z0-9]/i.test(key)) return k.sequence === key || k.name === key;
  // Uppercase letter means shift+letter.
  if (key.length === 1 && /[A-Z]/.test(key)) return k.name === key.toLowerCase() && !!k.shift;
  if (mods.has("shift") !== !!k.shift) return false;
  const name = key.toLowerCase();
  return k.name === name || (name === "enter" && k.name === "return") || (name === "esc" && k.name === "escape") || (name === "space" && k.name === " ");
}

/** A bare printable key ("n", "q", "?", "G"): typing it must reach the text field, never a command. */
export function isTextKeySpec(spec: string): boolean {
  const first = keysOf(spec)[0] ?? "";
  return (!first.includes("+") && [...first].length === 1) || first === "space" || first === "+";
}

/** Pretty label for help/palette: "ctrl+k" → "^K", "shift+tab" → "⇧Tab", "space w v" → "Space w v". */
export function keyLabel(spec: string): string {
  if (isSequence(spec)) return keysOf(spec).map(keyLabel).join(" ");
  const parts = spec.split("+");
  const key = parts.pop()! || "+";
  const mods = parts.map((m) => (m === "ctrl" ? "^" : m === "shift" ? "⇧" : m === "alt" || m === "meta" ? "⌥" : m)).join("");
  const pretty: Record<string, string> = { tab: "Tab", return: "⏎", enter: "⏎", escape: "Esc", esc: "Esc", space: "Space", up: "↑", down: "↓", f2: "F2" };
  return mods + (pretty[key] ?? (mods.includes("^") ? key.toUpperCase() : key));
}

/** How a pressed key is written in a spec, for showing what has been typed so far. */
export function specOf(k: KeyLike): string {
  const name = k.name === " " ? "space" : k.name;
  if (name.length === 1 && /[a-z]/.test(name)) return `${k.ctrl ? "ctrl+" : ""}${k.meta || k.option ? "alt+" : ""}${k.shift ? name.toUpperCase() : name}`;
  const char = k.sequence && k.sequence.length === 1 && k.sequence > " " ? k.sequence : name;
  return `${k.ctrl ? "ctrl+" : ""}${char}`;
}
