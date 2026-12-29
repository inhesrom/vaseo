/** The ":" line: a few of vim's commands, then any action by name. */
import { THEMES } from "../theme/themes";
import * as L from "../ui/workspace/layout-model";
import type { Command, CommandCtx } from "./commands";

export interface LineCommand {
  names: string[];
  /** What it does, for the list under the line. */
  title: string;
  arg?: string;
  /** Runs a named action, or does something of its own. */
  run: string | ((c: CommandCtx, arg: string) => string | void);
}

export const LINE_COMMANDS: LineCommand[] = [
  { names: ["q", "quit", "close"], title: "Close this tab, and archive its agent", run: "tab.close" },
  { names: ["qa", "quitall"], title: "Quit vaseo", run: "app.quit" },
  { names: ["vs", "vsplit"], title: "Split side by side", run: "win.vsplit" },
  { names: ["sp", "split"], title: "Split one above the other", run: "win.split" },
  { names: ["only"], title: "Keep only this split", run: "win.only" },
  { names: ["term", "terminal"], title: "New terminal", run: "terminal.new" },
  { names: ["tabn"], title: "Next tab", run: "tab.next" },
  { names: ["tabp"], title: "Previous tab", run: "tab.previous" },
  { names: ["e", "edit"], title: "Open a file to read", arg: "path", run: (c, path) => {
    if (!path) return "Which file? For example :e src/index.ts";
    c.ui.actions.setFilePath(path.replace(/^\.\//, ""));
    c.ui.actions.setFocus("main");
  } },
  { names: ["grep", "rg"], title: "Search inside files", arg: "text", run: (c, text) => void c.grep?.(text) },
  { names: ["theme", "colorscheme", "colo"], title: "Change theme", arg: "name", run: (c, name) => {
    const all = [...THEMES.map((t) => t.name as string), ...c.settings.getState().customThemes.map((t) => t.name)];
    const theme = all.find((t) => t === name) ?? all.find((t) => t.startsWith(name));
    if (!name || !theme) return `No theme "${name}". There is: ${all.join(", ")}`;
    c.settings.actions.update({ theme });
  } },
  { names: ["h", "help"], title: "All keys", run: "help.open" },
];

/** Runs a line. Returns what went wrong, or nothing. */
export function runLine(line: string, c: CommandCtx, commands: Command[], run: (id: string) => void): string | void {
  const text = line.trim().replace(/^:+/, "");
  if (!text) return;
  if (/^\d+$/.test(text)) return void c.goToLine?.(Number(text));
  const [, name = "", rest = ""] = /^(\S+?)!?(?:\s+(.*))?$/.exec(text) ?? [];
  const known = LINE_COMMANDS.find((x) => x.names.includes(name));
  if (known) {
    if (typeof known.run !== "string") return known.run(c, rest.trim());
    return run(known.run);
  }
  const available = commands.filter((x) => x.when?.(c) ?? true);
  const action = available.find((x) => x.id === text) ?? available.find((x) => x.title.toLowerCase().replace(/…$/, "") === text.toLowerCase());
  if (!action) return `Not a command: ${name}`;
  run(action.id);
}

/** Commands that match what has been typed, for the list under the line. */
export function suggest(line: string, c: CommandCtx, commands: Command[]): { text: string; title: string }[] {
  const q = line.trim().toLowerCase();
  if (/\s/.test(line.trimStart())) return [];
  const own = LINE_COMMANDS.filter((x) => x.names.some((n) => n.startsWith(q))).map((x) => ({ text: `${x.names[0]}${x.arg ? " " : ""}`, title: x.arg ? `${x.title} (${x.arg})` : x.title }));
  const actions = q.length < 2 ? [] : commands.filter((x) => !x.hidden && (x.when?.(c) ?? true) && `${x.id} ${x.title}`.toLowerCase().includes(q)).map((x) => ({ text: x.id, title: x.title.replace(/…$/, "") }));
  return [...own, ...actions].slice(0, 8);
}

export const splitWith = (dir: "row" | "column", tab?: string) => (l: L.Layout) => L.splitLeaf(l, dir, tab);
