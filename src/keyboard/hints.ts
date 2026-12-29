/** What the keys do right now, for the hint line and for lists of things to do. */
import { pickerVisible, selection, type Command, type CommandCtx } from "./commands";
import { nextKeys } from "./dispatch";
import { isTextKeySpec, keyLabel } from "./keys";
import { btwShown, layoutOf, panelShown, viewKey } from "../stores/ui";
import { isHtmlPath } from "../ui/explorer/html";
import { isMarkdownPath, opener } from "../ui/explorer/rendered";
import { isUnread } from "../ui/sidebar/model";
import { focusedLeaf, parseTab } from "../ui/workspace/layout-model";

export interface Hint {
  key: string;
  title: string;
}

/** The shortest key of a command, as it is shown. While typing, plain letters are text. */
export function commandKey(c: Pick<Command, "keys">, typing = false): string {
  const labels = c.keys.filter((k) => !typing || !isTextKeySpec(k)).map(keyLabel);
  return labels.reduce((best, k) => (!best || [...k].length < [...best].length ? k : best), "");
}

/** `here` belongs to the focused pane; `always` works in all of them and is kept when space runs out. */
export function hintsFor(ctx: CommandCtx, commands: Command[]): { here: Hint[]; always: Hint[] } {
  const u = ctx.ui.getState();
  const none = { here: [], always: [] };
  if (u.modal) return none; // dialogs show their own
  if (u.visual) return { here: [hint("j/k", "extend"), hint("o", "other end"), hint("y", "copy"), hint("Esc", "cancel")], always: [] };
  const next = nextKeys(u.pendingKeys);
  if (next.length) return { here: next.map((n) => hint(keyLabel(n.key), n.group ? `${n.title} …` : n.title)), always: [hint("Esc", "cancel")] };

  const typing = u.focus === "composer" || u.focus === "btw" || u.focus === "terminal";
  /** A command's hint, or nothing when it has no key or does not apply. */
  const cmd = (id: string, title: string): Hint[] => {
    const c = commands.find((x) => x.id === id);
    const key = c && (c.when?.(ctx) ?? true) ? commandKey(c, typing) : "";
    return key ? [hint(key, title)] : [];
  };
  const others = u.sidebarVisible || panelShown(u) || btwShown(u);
  const [forward, back] = [cmd("focus.cycle", "switch pane")[0], cmd("focus.cycleBack", "previous pane")[0]];
  const panes = forward && back ? [hint(`${forward.key}/${back.key}`, "panes")] : [forward, back].filter((h) => h !== undefined);
  const always = [...(others ? panes : []), hint("Space", "menu"), ...cmd("help.open", "all keys")];

  if (u.focus === "terminal") return { here: [...cmd("terminal.toggle", "leave the terminal"), hint("^\\ ^N", "stop typing")], always: [] };
  if (u.focus === "btw") return { here: [hint("⏎", "send"), hint("⌥⏎", "new line"), hint("Esc", "stop writing")], always: [] };
  if (u.focus === "btwNormal") return { here: [...cmd("btw.close", "close side chat"), ...cmd("composer.focus", "write"), hint("j/k", "scroll"), hint("Esc", "back")], always };
  if (u.focus === "composer") return { here: [...cmd("agent.cancel", "stop the agent"), hint("@", "mention a file"), hint("/", "commands"), ...cmd("agent.cycleMode", "next agent mode"), ...cmd("palette.open", "command palette")], always: [hint("Esc", "stop writing")] };
  if (u.focus === "panel") return { here: [hint("j/k", "move"), hint("[ ]", "files · changes · PR"), ...cmd("panel.toggle", "close panel"), hint("Esc", "back")], always };
  if (u.focus === "sidebar") {
    const onWorkspace = !!u.cursor?.includes(":ws:");
    const [hostId, workspaceId] = u.cursor?.split(":ws:") ?? [];
    const under = onWorkspace ? ctx.store.getState().hosts[hostId!]?.workspaces[workspaceId!] : undefined;
    const isHidden = !!u.hiddenWorkspaces[`${hostId}:${workspaceId}`];
    const anyHidden = Object.keys(u.hiddenWorkspaces).length > 0;
    const onStatus = !!u.cursor?.startsWith("~status:");
    return {
      here: [
        hint("j/k", "move"),
        hint("⏎", onWorkspace ? "open" : "fold"),
        ...cmd("agent.new", "new agent"),
        ...(onWorkspace ? [isHidden ? hint("u", "unhide") : hint("x", "hide"), isUnread(under) ? hint("r", "mark read") : hint("R", "mark unread")] : []),
        ...(anyHidden ? [hint("U", u.showHiddenWorkspaces ? "unlist hidden" : "show hidden")] : []),
        ...cmd("workspace.new", "new workspace"),
        ...(onStatus ? [] : [hint("m", "row menu")]),
        ...(onWorkspace ? [hint("c", "rename"), hint("f", "favourite")] : []),
        ...(onStatus ? [] : [hint("a", onWorkspace ? "archive" : "remove project")]),
        hint("s", "group by"),
      ],
      always,
    };
  }

  const key = viewKey(u);
  const tabs = key ? focusedLeaf(layoutOf(u, key)).tabs : null;
  if (!selection(ctx).workspace || !tabs) return { here: [...cmd("workspace.new", "new workspace"), ...cmd("workspace.open", "add folder"), ...cmd("jump.open", "jump to anything")], always };
  if (pickerVisible(ctx)) return { here: [hint("j/k", "move"), hint("⏎", "open"), hint("Esc", tabs.tabs.length ? "cancel" : "workspaces")], always };

  const tab = tabs.active ? parseTab(tabs.active) : null;
  const pr = key ? ctx.store.getState().changes[key]?.pr : null;
  const changed = tab?.kind === "diff" && key ? ctx.store.getState().changes[key]?.files.find((f) => f.path === tab.ref) : undefined;
  const opens = opener(changed);
  const own: Record<string, Hint[]> = {
    agent: [...cmd("agent.cancel", "stop the agent"), ...cmd("composer.focus", "write"), hint("j/k", "move"), hint("e", "expand activity")],
    terminal: cmd("terminal.focus", "type here"),
    diff: [...(opens ? [...(isHtmlPath(changed!.path) ? [hint("r", "page")] : []), hint("o", opens.title)] : []), hint("j/k", "move"), hint("] c", "next change"), hint("] f", "next file"), hint("Esc", "close")],
    file: tab && isHtmlPath(tab.ref) ? [hint("r", "page or source"), hint("o", "open in browser"), hint("j/k", "move"), hint("v", "select")] : [...(tab && isMarkdownPath(tab.ref) ? [hint("r", "preview or source")] : []), hint("hjkl", "move"), hint("v", "select"), hint("yy", "copy the line")],
    pr: [hint("j/k", "move"), ...(pr ? [hint("o", "open in browser")] : []), hint("r", "refresh")],
  };
  return {
    here: [
      ...(u.search ? [...cmd("search.next", "next match"), ...cmd("search.previous", "previous match"), ...cmd("search.clear", "stop searching")] : []),
      ...cmd("agent.permissions", "answer"),
      ...(tab ? own[tab.kind]! : []),
      ...cmd("tab.pick", "new tab"),
      hint("x", "close tab"),
      ...(tabs.tabs.length > 1 ? cmd("tab.next", "next tab") : []),
      ...(tab && tab.kind !== "terminal" && !u.search ? cmd("search.start", "search") : []),
      ...cmd("panel.toggle", "files & changes"),
    ],
    always,
  };
}

const hint = (key: string, title: string): Hint => ({ key, title });

const cells = (h: Hint) => [...h.key].length + 1 + [...h.title].length;
export const HINT_GAP = 3;
/** As many hints as fit, in order, always keeping room for `always` where there is any. */
export function fitHints({ here, always }: { here: Hint[]; always: Hint[] }, width: number): Hint[] {
  const take = (list: Hint[], room: number) => {
    const out: Hint[] = [];
    for (const h of list) {
      const need = cells(h) + HINT_GAP;
      if (need > room) break;
      room -= need;
      out.push(h);
    }
    return { out, room };
  };
  // The last hint needs no gap after it.
  const kept = take([...always].reverse(), width + HINT_GAP);
  return [...take(here, kept.room).out, ...kept.out.reverse()];
}
