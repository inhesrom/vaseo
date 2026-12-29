// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
/**
 * Central key routing. App installs the context; every view calls viewShouldIgnore()
 * first, so a key is handled by exactly one owner:
 *   dialog open → the dialog · composer, side chat or terminal → that field (+ modifier commands) ·
 *   Visual mode → the selection · otherwise → a key sequence, a command, or the focused view.
 */
import { isSequence, isTextKeySpec, keysOf, matchKey, specOf, type KeyLike } from "./keys";
import { resolveCommands, type Command, type CommandCtx } from "./commands";
import { armCount, clearCount, countDigit, holdCount, typedCount } from "./motions";
import { textKey } from "./text-keys";
import { visualKey } from "./visual";

let ctx: CommandCtx | null = null;
let commands: Command[] = [];
let sequences: { keys: string[]; command: Command }[] = [];
let consumed: KeyLike | null = null;

function setCommands(list: Command[]) {
  commands = list;
  sequences = list.flatMap((command) => command.keys.filter(isSequence).map((spec) => ({ keys: keysOf(spec), command })));
}

export function installDispatcher(c: CommandCtx) {
  ctx = c;
  pressed = [];
  clearCount();
  setCommands(resolveCommands(c.settings.getState().settings.keymap));
}

export function refreshKeymap() {
  if (ctx) setCommands(resolveCommands(ctx.settings.getState().settings.keymap));
}

export function activeCommands(): Command[] {
  return commands;
}

function findCommand(k: KeyLike): Command | undefined {
  if (!ctx) return undefined;
  const focus = ctx.ui.getState().focus;
  const inComposer = focus === "composer" || focus === "btw";
  return commands.find((c) => {
    if (focus === "terminal" && c.id !== "terminal.toggle") return false;
    // While typing, a bare printable key belongs to the text field even if a
    // command (or a user remap) lists it; only modifier/special keys still run.
    if (inComposer && !c.inComposer) return false;
    const hit = c.keys.some((spec) => matchKey(k, spec) && !((inComposer || focus === "terminal") && isTextKeySpec(spec)));
    return hit && (c.when?.(ctx!) ?? true);
  });
}

const run = (c: Command) => void Promise.resolve(c.run(ctx!)).catch(() => {});

// ── Sequences: "space w v", "g t", "] c" ─────────────────────────────────────

/** Keys pressed so far of a sequence. */
let pressed: KeyLike[] = [];

const show = () => ctx?.ui.actions.setPendingKeys([...(typedCount() ? [String(typedCount())] : []), ...pressed.map(specOf)]);

function reset() {
  pressed = [];
  clearCount();
  show();
}

const follows = (keys: string[]) => pressed.every((k, i) => keys[i] !== undefined && matchKey(k, keys[i]!));

/** True when the key belongs to a sequence or a count, finished or not. */
function sequenceKey(k: KeyLike): boolean {
  const { focus } = ctx!.ui.getState();
  if (pressed.length && (k.name === "escape" || k.name === "backspace")) {
    if (k.name === "escape") reset();
    else {
      pressed.pop();
      show();
    }
    return true;
  }
  if (!pressed.length && /^[0-9]$/.test(k.name) && !k.ctrl && !k.meta && !k.option && countDigit(Number(k.name))) {
    show();
    return true;
  }
  if (!pressed.length) armCount();
  pressed.push(k);
  const open = sequences.filter((s) => follows(s.keys) && (s.command.when?.(ctx!) ?? true));
  const done = open.find((s) => s.keys.length === pressed.length);
  if (done) {
    pressed = [];
    show();
    run(done.command);
    return true;
  }
  if (open.length) {
    show();
    return true;
  }
  const wasPending = pressed.length > 1;
  pressed = [];
  show();
  return wasPending; // an unknown ending cancels the sequence instead of doing something else
}

/** What can follow the keys pressed so far, for the popup. */
export interface NextKey {
  key: string;
  title: string;
  /** Opens another level. */
  group: boolean;
}
export function nextKeys(pending: string[]): NextKey[] {
  const typed = pending.filter((p) => !/^\d+$/.test(p));
  if (!ctx || !typed.length) return [];
  const out = new Map<string, NextKey>();
  for (const s of sequences) {
    if (!typed.every((p, i) => s.keys[i] === p) || !(s.command.when?.(ctx) ?? true)) continue;
    const key = s.keys[typed.length];
    if (!key) continue;
    const group = s.keys.length > typed.length + 1;
    if (group) out.set(key, { key, title: GROUP_TITLES[[...typed, key].join(" ")] ?? "more", group });
    else if (!out.has(key)) out.set(key, { key, title: s.command.short ?? s.command.title.replace(/…$/, "").toLowerCase(), group });
  }
  return [...out.values()];
}
const GROUP_TITLES: Record<string, string> = {
  "space w": "windows", "space a": "agent", "space s": "search", "space g": "git", "space h": "hosts", "space b": "tabs",
};

// ── Terminal mode ────────────────────────────────────────────────────────────

let leaving = false;
/** Ctrl+\ then Ctrl+N stops typing in a terminal, as in Neovim. Ctrl+\ twice sends it to the program. */
function leaveTerminal(k: KeyLike): boolean {
  if (!ctx || ctx.ui.getState().focus !== "terminal") {
    leaving = false;
    return false;
  }
  if (k.ctrl && (k.name === "\\" || k.sequence === "\x1c")) {
    leaving = !leaving;
    return leaving;
  }
  const was = leaving;
  leaving = false;
  if (!was || !k.ctrl || k.name !== "n") return false;
  ctx.ui.actions.setFocus("main");
  return true;
}

/** Runs the matching global command, if any. Returns true when the key was consumed. */
export function dispatchGlobal(k: KeyLike): boolean {
  consumed = null;
  const used = route(k);
  if (used) consumed = k;
  return used;
}

function route(k: KeyLike): boolean {
  if (!ctx) return false;
  const u = ctx.ui.getState();
  if (u.modal) {
    if (pressed.length || typedCount()) reset();
    return false;
  }
  if (leaveTerminal(k)) return true;
  if (u.visual) return visualKey(ctx, k);
  const normal = u.focus === "main" || u.focus === "sidebar" || u.focus === "panel" || u.focus === "btwNormal";
  if (normal && !pressed.length && textKey(ctx, k)) return true;
  if (normal && sequenceKey(k)) return true;
  if (!normal && pressed.length) reset();
  const cmd = findCommand(k);
  if (!cmd) return false;
  run(cmd);
  return true;
}

/** Views call this first: true when a dialog owns input or the key has already been used. */
export function viewShouldIgnore(k: KeyLike): boolean {
  if (!ctx) return false;
  if (k === consumed) return true;
  const u = ctx.ui.getState();
  if (u.modal || u.visual) return true;
  return !!findCommand(k);
}

export function runCommand(id: string) {
  const cmd = commands.find((c) => c.id === id);
  if (ctx && cmd && (cmd.when?.(ctx) ?? true)) run(cmd);
}

export const commandContext = () => ctx;
export { holdCount };
