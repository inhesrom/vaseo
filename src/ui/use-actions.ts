import { useMemo } from "react";
import { resolveCommands, type CommandCtx } from "../keyboard/commands";
import { commandKey } from "../keyboard/hints";
import { useApp, useSession, useSettings, useUi } from "../stores/context";
import type { Action } from "./ActionList";

/** The commands among these that apply now, with their current keys. */
export function useActions(wanted: { id: string; title: string; /** Whether to offer it; its command's own test by default. */ when?: (ctx: CommandCtx) => boolean }[]): Action[] {
  const app = useApp();
  const keymap = useSettings((s) => s.settings.keymap);
  const commands = useMemo(() => new Map(resolveCommands(keymap).map((c) => [c.id, c])), [keymap]);
  const ctx: CommandCtx = { ...app, quit: () => {} };
  const read = () => wanted.filter((w) => (w.when ?? commands.get(w.id)?.when)?.(ctx) ?? true).map((w) => w.id).join(" ");
  useSession(read);
  const ids = useUi(read).split(" ");
  return wanted.filter((w) => ids.includes(w.id)).map((w) => ({ id: w.id, title: w.title, key: commandKey(commands.get(w.id) ?? { keys: [] }) }));
}
