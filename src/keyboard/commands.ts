// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
/**
 * Every app action is a named command. The palette, the help screen, key handling and
 * user keymaps (settings.keymap) all read this one registry — the Desktop app's
 * action-id pattern, adapted to a terminal.
 */
import type { CliRenderer } from "@opentui/core";
import { IS_WEB } from "#platform";
import { clampTextSize, defaultTextSize } from "../config/settings";
import * as L from "../ui/workspace/layout-model";
import { count, focusedMotions, hasCount, holdCount } from "./motions";
import { startVisual } from "./visual";
import { askToCleanArchive, daysText } from "../archive-cleanup";
import { closeTab } from "../ui/workspace/close-tab";
import { activateTab, closeTab as closeTabModel, cycleTab, openTab, selectTabIndex } from "../ui/workspace/tabs-model";
import { composerHandle } from "../ui/agent/composer-handle";
import { isDelegatedAgent } from "@getpaseo/protocol/agent-labels";
import type { RuntimeManager } from "../paseo/runtime-manager";
import { usageLine } from "../paseo/usage";
import type { PaseoAgent } from "@getpaseo/client";
import type { SessionStore } from "../stores/session";
import type { SettingsStore } from "../stores/settings";
import { panesShown, layoutOf, tabsKey, type UiStore } from "../stores/ui";
import { openAddFolder, openNewWorkspace } from "../ui/new-workspace/open";
import { isUnread, workspaceLabel } from "../ui/sidebar/model";
import { canStop } from "../ui/status";
import { hideWorkspace, setFavourite, setRead, unhideWorkspace } from "../ui/sidebar/workspace-actions";

const { canRename, parseTab, tabId } = L;

export interface CommandCtx {
  ui: UiStore;
  store: SessionStore;
  runtimes: RuntimeManager;
  settings: SettingsStore;
  quit: () => void;
  renderer?: CliRenderer;
  /** Copies text and says so. */
  copy?: (text: string) => void;
  /** Presses a plain key in the focused view, for motions spelled as sequences. */
  press?: (name: string) => void;
  /** Searches file contents on the host. */
  grep?: (text: string) => void;
  goToLine?: (line: number) => void;
}

export interface Command {
  id: string;
  title: string;
  /** Shorter name for the key popup. */
  short?: string;
  group: "General" | "Navigation" | "Workspace" | "Terminal" | "Tabs" | "Windows" | "Move" | "Search" | "Agent" | "Hosts" | "Appearance";
  keys: string[];
  /** Also fires while typing in the composer (only for modifier/escape keys). */
  inComposer?: boolean;
  /** Hidden from the palette (still in help). */
  hidden?: boolean;
  when?: (ctx: CommandCtx) => boolean;
  /** Current value shown in the palette when the command has no key (e.g. the live mode). */
  detail?: (ctx: CommandCtx) => string | undefined;
  run: (ctx: CommandCtx) => void | Promise<void>;
}

/** The selected workspace and active agent tab on the active host, read live. */
export function selection(ctx: Pick<CommandCtx, "ui" | "store">) {
  const s = ctx.store.getState();
  const u = ctx.ui.getState();
  const hostId = s.activeHostId;
  const host = hostId ? s.hosts[hostId] : undefined;
  const workspaceId = hostId ? u.selectedWorkspace[hostId] : undefined;
  const workspace = workspaceId ? host?.workspaces[workspaceId] : undefined;
  const tabs = hostId && workspaceId ? u.tabs[tabsKey(hostId, workspaceId)] : undefined;
  const agentId = !u.pickerOpen ? tabs?.active ?? undefined : undefined;
  const agent = agentId ? host?.agents[agentId] : undefined;
  return { hostId, host, workspaceId, workspace, agentId: agent ? agentId : undefined, agent };
}

/** The terminal in the open tab, if that is what it shows. */
export function activeTerminal(c: Pick<CommandCtx, "ui" | "store">) {
  const { host, hostId, workspaceId } = selection(c);
  const u = c.ui.getState();
  const id = hostId && workspaceId && !u.pickerOpen ? u.tabs[tabsKey(hostId, workspaceId)]?.active : null;
  const tab = id ? parseTab(id) : null;
  return tab?.kind === "terminal" ? (host?.terminals[tab.ref] ?? { id: tab.ref, name: "Terminal" }) : undefined;
}

const closedTabs = (c: CommandCtx) => {
  const { hostId, workspaceId } = selection(c);
  return hostId && workspaceId ? c.ui.getState().closedTabs[tabsKey(hostId, workspaceId)] : undefined;
};

export async function newTerminal(c: CommandCtx) {
  const { hostId, workspaceId } = selection(c);
  const runtime = hostId ? c.runtimes.get(hostId) : undefined;
  if (!runtime || !hostId || !workspaceId) return;
  try {
    const id = await runtime.createTerminal(workspaceId, c.settings.getState().settings.terminalShell);
    c.ui.actions.showTab(tabsKey(hostId, workspaceId), tabId("terminal", id));
    c.ui.actions.setFocus("terminal");
  } catch (err) {
    c.ui.actions.toast(`No terminal: ${err instanceof Error ? err.message : String(err)}`, "error", 6000);
  }
}

/** To the last used terminal (or a first one), and from a terminal back to the last other tab. */
function toggleTerminal(c: CommandCtx) {
  const { hostId, workspaceId } = selection(c);
  if (!hostId || !workspaceId) return;
  const u = c.ui.getState();
  const key = tabsKey(hostId, workspaceId);
  const isTerminal = (id: string) => parseTab(id).kind === "terminal";
  const l = layoutOf(u, key);
  const here = L.focusedLeaf(l).tabs;
  if (activeTerminal(c) && u.focus === "terminal") {
    const back = here.mru.find((id) => !isTerminal(id)) ?? here.tabs.find((id) => !isTerminal(id));
    c.ui.actions.setFocus("main");
    if (back) c.ui.actions.updateTabs(key, (s) => activateTab(s, back));
    return;
  }
  const everywhere = [here, ...L.leaves(l.root).map((x) => x.tabs)];
  const target = activeTerminal(c) ? here.active! : everywhere.map((t) => t.mru.find(isTerminal) ?? t.tabs.find(isTerminal)).find(Boolean);
  if (!target) return newTerminal(c);
  c.ui.actions.showTab(key, target);
  c.ui.actions.setFocus("terminal");
}

const hasAgent = (c: CommandCtx) => !!selection(c).agent;

/**
 * Confirm deletion of the active agent or an explicitly picked agent.
 */
export function confirmDeleteAgent(
  c: Pick<CommandCtx, "ui" | "store">,
  agent: Pick<PaseoAgent, "id" | "title"> | undefined = selection(c).agent,
) {
  if (!agent) return;
  c.ui.actions.openModal({
    kind: "confirm",
    title: "Delete agent?",
    body: `"${agent.title || "Untitled agent"}" will be stopped and permanently deleted along with its subagents at every depth.`,
    confirmLabel: "Delete",
    action: "agent.delete",
    payload: agent.id,
  });
}
export function confirmArchiveWorkspace(c: Pick<CommandCtx, "ui" | "store">, hostId: string, workspaceId: string) {
  const workspace = c.store.getState().hosts[hostId]?.workspaces[workspaceId];
  if (!workspace || workspace.archivingAt) return;
  c.ui.actions.openModal({
    kind: "confirm",
    title: "Archive workspace?",
    body: `Archive “${workspaceLabel(workspace)}” and its agents and terminals? ${
      workspace.workspaceKind === "worktree" ? "Paseo may remove its managed worktree." : "Its folder stays on disk."
    }`,
    confirmLabel: "Archive",
    action: "workspace.archive",
    payload: { hostId, workspaceId },
  });
}

export function confirmRemoveProject(c: Pick<CommandCtx, "ui" | "store">, hostId: string, projectId: string) {
  const host = c.store.getState().hosts[hostId];
  const project = host?.projects[projectId];
  if (!project) return;
  const where = Object.keys(c.store.getState().hosts).length > 1 ? `Paseo on ${host.config.label}` : "Paseo";
  c.ui.actions.openModal({
    kind: "confirm",
    title: "Remove project?",
    body: `Remove “${project.projectCustomName || project.projectDisplayName || projectId}” from ${where}? All its workspaces and agents will be archived and terminals stopped. The project folder stays on disk; Paseo may remove managed worktrees.`,
    confirmLabel: "Remove",
    action: "project.remove",
    payload: { hostId, projectId },
  });
}

/**
 * Focuses the composer, or in the side chat its own box. On the next tick: the key that triggered
 * the focus (`i`, Enter) is still being dispatched to the text field, which would insert it as text.
 */
const focusComposer = (c: CommandCtx) => {
  const to = c.ui.getState().focus === "btwNormal" ? "btw" : "composer";
  setTimeout(() => c.ui.actions.setFocus(to), 0);
};
const runtimeOf = (c: CommandCtx) => {
  const { hostId } = selection(c);
  return hostId ? c.runtimes.get(hostId) : undefined;
};

async function attempt(ctx: CommandCtx, work: () => Promise<unknown>, ok?: string) {
  try {
    await work();
    if (ok) ctx.ui.actions.toast(ok, "success");
  } catch (err) {
    ctx.ui.actions.toast(err instanceof Error ? err.message : String(err), "error", 6000);
  }
}

/** The side chat is selected, not typed in. */
const inSideChat = (c: CommandCtx) => c.ui.getState().focus === "btwNormal";
/** When x last closed the side chat: held down, it must not go on to close the tab beside it. */
export const sideChatClosed = { at: 0 };
const inMain = (c: CommandCtx) => c.ui.getState().focus === "main" && !!selection(c).workspace;
/** The focused split shows the "new tab" page instead of a tab. */
export const pickerVisible = (c: Pick<CommandCtx, "ui" | "store">) => {
  const { hostId, workspaceId, workspace } = selection(c);
  const u = c.ui.getState();
  return !!workspace && (u.pickerOpen || !u.tabs[tabsKey(hostId!, workspaceId!)]?.tabs.length);
};
const inPicker = (c: CommandCtx) => inMain(c) && pickerVisible(c);
const searching = (c: CommandCtx) => inMain(c) && !!c.ui.getState().search && !pickerVisible(c);
const layout = (c: CommandCtx, fn: (l: L.Layout) => L.Layout) => {
  c.ui.actions.updateLayout(fn);
  if (["sidebar", "panel", "btwNormal"].includes(c.ui.getState().focus)) c.ui.actions.setFocus("main");
};
/** What a new split shows: the same tab, unless it is a terminal, which has only one size. */
const split = (c: CommandCtx, dir: "row" | "column") => {
  const tabs = tabsOf(c);
  const next = tabs?.active && parseTab(tabs.active).kind === "terminal" ? (tabs.mru.find((x) => x !== tabs.active) ?? null) : undefined;
  layout(c, (l) => L.splitLeaf(l, dir, next));
  if (next === null) c.ui.actions.setPickerOpen(true);
};
const tabsOf = (c: CommandCtx) => {
  const { hostId, workspaceId } = selection(c);
  return hostId && workspaceId ? c.ui.getState().tabs[tabsKey(hostId, workspaceId)] : undefined;
};

/** Moves the focus one pane over, across splits, the sidebar, the side chat and the files panel. */
function focusToward(c: CommandCtx, dir: "left" | "right" | "up" | "down") {
  const { ui } = c;
  for (let i = count(); i > 0; i--) {
    const u = ui.getState();
    const panes = panesShown(u, c.settings.getState().settings.panelSide);
    const here = panes.includes(u.focus) ? u.focus : "main";
    const beside = dir === "left" || dir === "right" ? panes[panes.indexOf(here) + (dir === "left" ? -1 : 1)] : undefined;
    if (here !== "main") {
      if (beside) ui.actions.setFocus(beside);
    } else {
      let moved = false;
      ui.actions.updateLayout((l) => {
        // Only the shape matters here, so any area with room for every split will do.
        const next = L.neighbour(l, dir, { x: 0, y: 0, width: 4000, height: 4000 });
        moved = !!next;
        return next ? L.focusLeaf(l, next) : l;
      });
      if (moved) continue;
      if (beside) ui.actions.setFocus(beside);
    }
  }
}

function openPrTab(c: CommandCtx) {
  const { hostId, workspaceId } = selection(c);
  if (!hostId || !workspaceId) return;
  c.ui.actions.showTab(tabsKey(hostId, workspaceId), tabId("pr"));
  c.ui.actions.setFocus("main");
}

function findNext(c: CommandCtx, delta: number) {
  const search = c.ui.getState().search;
  if (!search) return;
  const at = focusedMotions(c.ui.getState()).find?.(search.query, delta) ?? null;
  c.ui.actions.setSearch({ query: search.query, at });
  if (!at) c.ui.actions.toast(`"${search.query}" is not here`, "info", 2500);
}

/** Runs ripgrep (or git grep) on the host, in a terminal tab. The text is an argument, never shell code. */
export async function grepFiles(c: CommandCtx, text: string) {
  const { hostId, workspaceId } = selection(c);
  const runtime = hostId ? c.runtimes.get(hostId) : undefined;
  if (!runtime || !hostId || !workspaceId || !text.trim()) return;
  try {
    const id = await runtime.createTerminal(workspaceId, "sh", ["-c", GREP, "vaseo-search", text], `Search: ${text}`);
    c.ui.actions.showTab(tabsKey(hostId, workspaceId), tabId("terminal", id));
    c.ui.actions.setFocus("terminal");
  } catch (err) {
    c.ui.actions.toast(`No search: ${err instanceof Error ? err.message : String(err)}`, "error", 6000);
  }
}
const GREP = `{ if command -v rg >/dev/null 2>&1; then rg --smart-case --line-number --heading --color=always -- "$1"; else git grep -n -i --heading --break --color=always -e "$1"; fi || echo "Nothing found for: $1"; } 2>&1 | less -R`;

/** The open tab, when it has a name of its own: files, diffs and pull requests are called what they are. */
const renamableTab = (c: CommandCtx) => {
  const { hostId } = selection(c);
  const tab = c.ui.getState().pickerOpen ? null : tabsOf(c)?.active;
  return hostId && tab && canRename(tab) ? { hostId, tab } : null;
};

const markSelected = (c: CommandCtx, read: boolean) => {
  const { hostId, workspaceId } = selection(c);
  if (hostId && workspaceId) return setRead({ ui: c.ui, store: c.store, runtimes: c.runtimes, hostId }, workspaceId, read);
};

const motion = (c: CommandCtx) => focusedMotions(c.ui.getState());

function changeTextSize(c: CommandCtx, by: number) {
  const size = clampTextSize((c.settings.getState().settings.textSize ?? defaultTextSize()) + by);
  c.settings.actions.update({ textSize: size });
  c.ui.actions.toast(`Text size ${size}`, "info", 1200);
}

export const COMMANDS: Command[] = [
  // Search comes first: while something is searched for, n and N step through it.
  { id: "search.next", title: "Next match", group: "Search", keys: ["n"], hidden: true, when: searching, run: (c) => findNext(c, 1) },
  { id: "search.previous", title: "Previous match", group: "Search", keys: ["N"], hidden: true, when: searching, run: (c) => findNext(c, -1) },
  { id: "search.clear", title: "Stop searching", group: "Search", keys: ["escape"], hidden: true, when: searching, run: (c) => c.ui.actions.setSearch(null) },
  { id: "search.start", title: "Search in this tab", short: "in this tab", group: "Search", keys: ["/", "space s s"], when: (c) => !!motion(c).find, run: (c) => c.ui.actions.openModal({ kind: "prompt", prompt: "/" }) },
  { id: "search.files", title: "Find a file", short: "files", group: "Search", keys: ["space s f"], when: (c) => !!selection(c).workspace, run: (c) => c.ui.actions.openModal({ kind: "jump", only: "files" }) },
  { id: "search.grep", title: "Search inside files", short: "grep", group: "Search", keys: ["space s g"], when: (c) => !!selection(c).workspace, run: (c) => c.ui.actions.openModal({ kind: "prompt", prompt: "grep" }) },
  { id: "jump.open", title: "Jump to anything", short: "jump to anything", group: "Search", keys: ["space space"], run: (c) => c.ui.actions.openModal({ kind: "jump" }) },
  { id: "line.open", title: "Command line", group: "General", keys: [":"], hidden: true, run: (c) => c.ui.actions.openModal({ kind: "prompt", prompt: ":" }) },

  { id: "move.top", title: "Top", group: "Move", keys: ["g g"], hidden: true, run: (c) => {
    if (c.ui.getState().focus === "main" && (motion(c).text || (hasCount() && motion(c).box))) return c.goToLine?.(count());
    holdCount(); // 5gg in a list goes to its fifth row
    c.press?.("home");
  } },
  { id: "move.hunkNext", title: "Next change", group: "Move", keys: ["] c"], hidden: true, when: (c) => !!motion(c).hunk, run: (c) => motion(c).hunk!(count()) },
  { id: "move.hunkPrevious", title: "Previous change", group: "Move", keys: ["[ c"], hidden: true, when: (c) => !!motion(c).hunk, run: (c) => motion(c).hunk!(-count()) },
  { id: "move.fileNext", title: "Next changed file", group: "Move", keys: ["] f"], hidden: true, when: (c) => !!motion(c).file, run: (c) => motion(c).file!(count()) },
  { id: "move.filePrevious", title: "Previous changed file", group: "Move", keys: ["[ f"], hidden: true, when: (c) => !!motion(c).file, run: (c) => motion(c).file!(-count()) },
  { id: "move.messageNext", title: "Your next message", group: "Move", keys: ["}", "] m"], hidden: true, when: (c) => inMain(c) && !!motion(c).message, run: (c) => motion(c).message!(count()) },
  { id: "move.messagePrevious", title: "Your previous message", group: "Move", keys: ["{", "[ m"], hidden: true, when: (c) => inMain(c) && !!motion(c).message, run: (c) => motion(c).message!(-count()) },
  { id: "visual.start", title: "Select lines to copy", group: "Move", keys: ["v", "V"], hidden: true, when: (c) => inMain(c) && !!motion(c).box, run: startVisual },

  { id: "win.vsplit", title: "Split side by side", short: "split │", group: "Windows", keys: ["space w v", "ctrl+w v"], when: (c) => !!selection(c).workspace, run: (c) => split(c, "row") },
  { id: "win.split", title: "Split one above the other", short: "split ─", group: "Windows", keys: ["space w s", "ctrl+w s"], when: (c) => !!selection(c).workspace, run: (c) => split(c, "column") },
  { id: "win.left", title: "Go left", short: "left", group: "Windows", keys: ["space w h", "ctrl+w h"], hidden: true, run: (c) => focusToward(c, "left") },
  { id: "win.down", title: "Go down", short: "down", group: "Windows", keys: ["space w j", "ctrl+w j"], hidden: true, run: (c) => focusToward(c, "down") },
  { id: "win.up", title: "Go up", short: "up", group: "Windows", keys: ["space w k", "ctrl+w k"], hidden: true, run: (c) => focusToward(c, "up") },
  { id: "win.right", title: "Go right", short: "right", group: "Windows", keys: ["space w l", "ctrl+w l"], hidden: true, run: (c) => focusToward(c, "right") },
  { id: "win.next", title: "Next split", short: "next", group: "Windows", keys: ["space w w", "ctrl+w w", "ctrl+w ctrl+w"], hidden: true, run: (c) => layout(c, (l) => L.cycleLeaf(l, 1)) },
  { id: "win.close", title: "Close this split", short: "close", group: "Windows", keys: ["space w c", "ctrl+w c", "ctrl+w q"], when: (c) => !!selection(c).workspace, run: (c) => layout(c, (l) => L.closeLeaf(l)) },
  { id: "win.only", title: "Keep only this split", short: "only this", group: "Windows", keys: ["space w o", "ctrl+w o"], when: (c) => !!selection(c).workspace, run: (c) => layout(c, (l) => L.single(L.focusedLeaf(l).tabs)) },
  { id: "win.move", title: "Move this tab to its own split", short: "move tab out", group: "Windows", keys: ["space w m"], when: (c) => (tabsOf(c)?.tabs.length ?? 0) > 1,
    run: (c) => layout(c, (l) => {
      const from = L.focusedLeaf(l);
      const tab = from.tabs.active;
      const next = L.splitLeaf(l, "row", tab);
      return tab ? L.updateLeaf(next, from.id, (t) => closeTabModel(t, tab)) : next;
    }) },
  { id: "win.zoom", title: "Zoom this split", short: "zoom", group: "Windows", keys: ["space z", "space w z"], when: (c) => !!selection(c).workspace, run: (c) => layout(c, (l) => ({ ...l, zoom: !l.zoom })) },
  { id: "win.equal", title: "Make splits equal", short: "equal", group: "Windows", keys: ["space w =", "ctrl+w ="], hidden: true, run: (c) => layout(c, L.equalize) },
  { id: "win.wider", title: "Wider", short: "wider", group: "Windows", keys: ["space w >", "ctrl+w >"], hidden: true, run: (c) => layout(c, (l) => L.resizeFocused(l, "row", 0.05 * count())) },
  { id: "win.narrower", title: "Narrower", short: "narrower", group: "Windows", keys: ["space w <", "ctrl+w <"], hidden: true, run: (c) => layout(c, (l) => L.resizeFocused(l, "row", -0.05 * count())) },
  { id: "win.taller", title: "Taller", short: "taller", group: "Windows", keys: ["space w +", "ctrl+w +"], hidden: true, run: (c) => layout(c, (l) => L.resizeFocused(l, "column", 0.05 * count())) },
  { id: "win.shorter", title: "Shorter", short: "shorter", group: "Windows", keys: ["space w -", "ctrl+w -"], hidden: true, run: (c) => layout(c, (l) => L.resizeFocused(l, "column", -0.05 * count())) },

  { id: "tab.next", title: "Next tab, or 3gt for the third", short: "next", group: "Tabs", keys: ["g t", "space b n"], hidden: true, when: (c) => !!tabsOf(c),
    run: (c) => c.ui.actions.updateLayout((l) => L.updateLeaf(l, l.focus, (t) => (hasCount() ? selectTabIndex(t, count() - 1) : cycleTab(t, 1)))) },
  { id: "tab.previous", title: "Previous tab", short: "previous", group: "Tabs", keys: ["g T", "space b p"], hidden: true, when: (c) => !!tabsOf(c),
    run: (c) => c.ui.actions.updateLayout((l) => L.updateLeaf(l, l.focus, (t) => cycleTab(t, -count()))) },
  { id: "tab.close", title: "Close tab (archives its agent)", short: "close tab", group: "Tabs", keys: ["space x"], when: (c) => !!tabsOf(c)?.active && !pickerVisible(c),
    run: (c) => {
      const { hostId, workspaceId } = selection(c);
      closeTab(c, hostId!, workspaceId!);
    } },
  { id: "tab.pick", title: "Open an agent or terminal here", short: "open here", group: "Tabs", keys: ["+", "space b o"], when: (c) => !!selection(c).workspace,
    run: (c) => {
      c.ui.actions.setPickerOpen(true);
      c.ui.actions.setFocus("main");
    } },
  { id: "tab.rename", title: "Rename this tab…", short: "rename", group: "Tabs", keys: ["space b r"], when: (c) => !!renamableTab(c),
    run: (c) => {
      const tab = renamableTab(c);
      if (tab) c.ui.actions.openModal({ kind: "renameTab", ...tab });
    } },
  { id: "newtab.terminal", title: "New terminal, on the new tab page", group: "Tabs", keys: ["t"], hidden: true, when: inPicker, run: newTerminal },
  { id: "newtab.file", title: "Find a file, on the new tab page", group: "Tabs", keys: ["f"], hidden: true, when: inPicker, run: (c) => c.ui.actions.openModal({ kind: "jump", only: "files" }) },

  { id: "palette.open", title: "Command palette", group: "General", keys: ["ctrl+k", "ctrl+p"], inComposer: true, hidden: true, run: (c) => c.ui.actions.openModal({ kind: "palette" }) },
  { id: "help.open", title: "Keyboard shortcuts", short: "all keys", group: "General", keys: ["?", "space ?"], run: (c) => c.ui.actions.openModal({ kind: "help" }) },
  { id: "settings.open", title: "Settings", group: "General", keys: [",", "ctrl+,", "space ,"], run: (c) => c.ui.actions.openModal({ kind: "settings" }) },
  { id: "app.quit", title: "Quit", group: "General", keys: ["q", "space q"], run: (c) => c.quit() },

  // Not while composing: there Tab completes a / command or indents (see Composer).
  { id: "focus.cycle", title: "Next pane", group: "Navigation", keys: ["tab"], inComposer: false, hidden: true, run: (c) => {
    c.ui.actions.cycleFocus(c.settings.getState().settings.panelSide);
  } },
  // Before agent.cycleMode, which has the same key while composing.
  { id: "focus.cycleBack", title: "Previous pane", group: "Navigation", keys: ["shift+tab"], hidden: true, run: (c) => c.ui.actions.cycleFocus(c.settings.getState().settings.panelSide, -1) },
  { id: "sidebar.toggle", title: "Toggle sidebar", short: "sidebar", group: "Navigation", keys: ["ctrl+b", "space e"], inComposer: true, run: (c) => c.ui.actions.toggleSidebar() },
  { id: "sidebar.groupBy", title: "Group workspaces by…", short: "group workspaces", group: "Navigation", keys: ["space o"],
    detail: (c) => c.settings.getState().settings.groupBy,
    run: (c) => c.ui.actions.openModal({ kind: "groupBy" }) },
  // Bare keys never reach a command while composing (see dispatch), so these only focus from outside.
  { id: "composer.focus", title: "Write a message", group: "Agent", keys: ["i"], when: hasAgent, run: focusComposer },
  // Enter opens the composer only from the conversation: in the sidebar it opens a workspace.
  { id: "composer.newline", title: "Write on a new line", group: "Agent", keys: ["o"], hidden: true, when: (c) => hasAgent(c) && c.ui.getState().focus === "main",
    run: (c) => void setTimeout(() => {
      c.ui.actions.setFocus("composer");
      setTimeout(() => composerHandle.hasText() && composerHandle.insert("\n"), 0);
    }, 0) },
  { id: "composer.focusEnter", title: "Write a message", group: "Agent", keys: ["return"], hidden: true, when: (c) => hasAgent(c) && ["main", "btwNormal"].includes(c.ui.getState().focus), run: focusComposer },

  { id: "workspace.open", title: "Add folder…", short: "add folder", group: "Workspace", keys: ["A", "space g f"], run: (c) => openAddFolder(c) },
  { id: "workspace.new", title: "New workspace…", short: "new workspace", group: "Workspace", keys: ["N", "space n"], run: (c) => openNewWorkspace(c) },
  { id: "btw.toggle", title: "Side chat (btw)", short: "side chat", group: "Agent", keys: ["B", "space a b"], inComposer: true,
    // One left open beside a file or terminal can still be closed.
    when: (c) => hasAgent(c) || c.ui.getState().btwOpen,
    run: (c) => {
      if (c.ui.getState().btwFits) c.ui.actions.toggleBtw();
      else c.ui.actions.toast("The side chat needs a wider window", "info", 2500);
    } },
  // Commands rather than keys of the pane: both move the focus to the main pane, whose own x and Esc
  // must not see the same press.
  { id: "btw.close", title: "Close the side chat", short: "close side chat", group: "Agent", keys: ["x"], hidden: true, when: inSideChat,
    run: (c) => {
      sideChatClosed.at = Date.now();
      c.ui.actions.toggleBtw();
    } },
  { id: "btw.leave", title: "Back to the conversation", group: "Agent", keys: ["escape"], hidden: true, when: inSideChat, run: (c) => c.ui.actions.setFocus("main") },
  { id: "btw.end", title: "End the side chat", group: "Agent", keys: [],
    when: (c) => {
      const { hostId, agentId } = selection(c);
      return !!hostId && !!agentId && !!c.ui.getState().btwSessions[`${hostId}:${agentId}`];
    },
    run: async (c) => {
      const { hostId, agentId } = selection(c);
      if (!hostId || !agentId) return;
      const key = `${hostId}:${agentId}`;
      const session = c.ui.getState().btwSessions[key];
      if (!session) return;
      c.ui.actions.setBtwSession(key, null);
      await c.runtimes.get(session.hostId)?.endSideChat(session.agentId).catch(() => {});
      c.ui.actions.toast("Side chat ended", "success");
    } },
  { id: "workspace.openIn", title: "Open workspace in…", group: "Workspace", keys: ["O"],
    when: (c) => !!selection(c).workspace,
    detail: (c) => selection(c).workspace?.project?.checkout?.currentBranch ?? undefined,
    run: (c) => {
      const { hostId, workspaceId } = selection(c);
      if (hostId && workspaceId) c.ui.actions.openModal({ kind: "openIn", hostId, workspaceId });
    } },
  { id: "workspace.rename", title: "Rename this workspace…", group: "Workspace", keys: [],
    when: (c) => !!selection(c).workspace,
    detail: (c) => selection(c).workspace?.title ?? undefined,
    run: (c) => {
      const { hostId, workspaceId } = selection(c);
      if (hostId && workspaceId) c.ui.actions.openModal({ kind: "renameWorkspace", hostId, workspaceId });
    } },
  { id: "workspace.favourite", title: "Favourite / unfavourite this workspace", group: "Workspace", keys: [],
    when: (c) => !!selection(c).workspace,
    run: (c) => {
      const { hostId, workspaceId } = selection(c);
      if (hostId && workspaceId) setFavourite({ ui: c.ui, store: c.store, runtimes: c.runtimes, hostId }, workspaceId);
    } },
  { id: "workspace.hide", title: "Hide this workspace from the sidebar", group: "Workspace", keys: [],
    when: (c) => !!selection(c).workspace,
    run: (c) => {
      const { hostId, workspaceId } = selection(c);
      if (hostId && workspaceId) hideWorkspace({ ui: c.ui, store: c.store, runtimes: c.runtimes, hostId }, workspaceId);
    } },
  { id: "workspace.unhide", title: "Unhide this workspace", group: "Workspace", keys: [],
    when: (c) => {
      const { hostId, workspaceId } = selection(c);
      return !!c.ui.getState().hiddenWorkspaces[`${hostId}:${workspaceId}`];
    },
    run: (c) => {
      const { hostId, workspaceId } = selection(c);
      if (hostId && workspaceId) unhideWorkspace({ ui: c.ui, store: c.store, runtimes: c.runtimes, hostId }, workspaceId);
    } },
  { id: "workspace.read", title: "Mark this workspace as read", group: "Workspace", keys: [],
    when: (c) => isUnread(selection(c).workspace),
    run: (c) => markSelected(c, true) },
  { id: "workspace.unread", title: "Mark this workspace as unread", group: "Workspace", keys: [],
    when: (c) => !!selection(c).workspace && !isUnread(selection(c).workspace),
    run: (c) => markSelected(c, false) },
  { id: "workspace.hidden.toggle", title: "Show hidden workspaces", group: "Workspace", keys: [],
    when: (c) => Object.keys(c.ui.getState().hiddenWorkspaces).length > 0,
    detail: (c) => (c.ui.getState().showHiddenWorkspaces ? "on" : "off"),
    run: (c) => c.ui.actions.toggleHiddenWorkspaces() },
  { id: "workspace.archive", title: "Archive a workspace…", short: "archive workspace", group: "Workspace", keys: ["space g A"],
    when: (c) => Object.values(selection(c).host?.workspaces ?? {}).some((w) => !w.archivingAt),
    run: (c) => c.ui.actions.openModal({ kind: "archiveWorkspace" }) },
  { id: "project.remove", title: "Remove a project…", group: "Workspace", keys: [],
    when: (c) => Object.keys(selection(c).host?.projects ?? {}).length > 0,
    run: (c) => c.ui.actions.openModal({ kind: "removeProject" }) },
  { id: "terminal.toggle", title: "Go to the terminal, or back", short: "terminal", group: "Terminal", keys: ["f2", "space t"], inComposer: true,
    when: (c) => !!selection(c).workspace, run: toggleTerminal },
  { id: "terminal.focus", title: "Type in this terminal", group: "Terminal", keys: ["i", "return"], hidden: true,
    when: (c) => c.ui.getState().focus === "main" && !!activeTerminal(c), run: (c) => void setTimeout(() => c.ui.actions.setFocus("terminal"), 0) },
  { id: "terminal.new", title: "New terminal", group: "Terminal", keys: ["space T"], when: (c) => !!selection(c).workspace, run: newTerminal },
  { id: "terminal.kill", title: "Close this terminal for good…", group: "Terminal", keys: [], when: (c) => !!activeTerminal(c),
    run: (c) => {
      const terminal = activeTerminal(c)!;
      c.ui.actions.openModal({ kind: "confirm", title: "Close terminal?", body: `“${terminal.title || terminal.name}” and anything running in it will stop, in Paseo too.`, confirmLabel: "Close it", action: "terminal.kill", payload: { hostId: selection(c).hostId, terminalId: terminal.id } });
    } },
  { id: "tabs.reopen", title: "Show closed tabs again", short: "reopen closed", group: "Tabs", keys: ["space b u"],
    when: (c) => !!closedTabs(c)?.length, detail: (c) => `${closedTabs(c)?.length ?? 0} closed here`,
    run: (c) => {
      const { hostId, workspaceId } = selection(c);
      c.ui.actions.reopenTabs(tabsKey(hostId!, workspaceId!));
    } },
  { id: "panel.toggle", title: "Toggle files & changes panel", group: "Workspace", keys: ["C"], when: (c) => !!selection(c).workspace,
    run: (c) => c.ui.actions.togglePanel() },
  { id: "panel.files", title: "Show files", group: "Workspace", keys: [], when: (c) => !!selection(c).workspace, run: (c) => c.ui.actions.openPanel("files") },
  { id: "panel.changes", title: "Show changes", short: "changes", group: "Workspace", keys: ["space g d"], when: (c) => !!selection(c).workspace, run: (c) => c.ui.actions.openPanel("changes") },
  { id: "panel.tree", title: "File tree", short: "file tree", group: "Workspace", keys: ["space r"], when: (c) => !!selection(c).workspace,
    run: (c) => {
      const u = c.ui.getState();
      if (u.panelOpen && u.panelTab === "files" && u.focus === "panel") c.ui.actions.togglePanel();
      else c.ui.actions.openPanel("files");
    } },
  { id: "pr.open", title: "Pull request", short: "pull request", group: "Workspace", keys: ["space g p"], when: (c) => !!selection(c).workspace, run: openPrTab },
  { id: "worktree.new", title: "New worktree…", short: "new worktree", group: "Workspace", keys: ["space g w"], when: (c) => !!selection(c).hostId, run: (c) => openNewWorkspace(c, undefined, { workIn: "worktree" }) },
  { id: "panel.pr", title: "Show pull request", group: "Workspace", keys: ["P"], when: (c) => !!selection(c).workspace, run: (c) => c.ui.actions.openPanel("pr") },
  { id: "pr.create", title: "Create pull request…", group: "Workspace", keys: ["space g P"],
    when: (c) => !!selection(c).workspace,
    run: (c) => {
      const { hostId, workspaceId, workspace } = selection(c);
      if (!hostId || !workspaceId) return;
      const info = c.store.getState().changes[`${hostId}:${workspaceId}`];
      if (info?.pr) return c.ui.actions.toast(`Already open: ${info.pr.url}`, "info", 12000);
      const branch = info?.checkout?.branch ?? workspace?.title ?? "this branch";
      const ahead = info?.checkout?.ahead ? ` ${info.checkout.ahead} commit${info.checkout.ahead === 1 ? "" : "s"} ahead of ${info.checkout.baseRef ?? "base"}.` : "";
      const dirty = info?.checkout?.isDirty ? " Uncommitted changes are not part of it." : "";
      c.ui.actions.openModal({
        kind: "confirm",
        title: "Create pull request?",
        body: `Branch ${branch}.${ahead}${dirty} The daemon pushes it and opens the pull request on the forge.`,
        confirmLabel: "Create PR",
        action: "workspace.pr",
        payload: `${hostId}:${workspaceId}`,
      });
    } },
  { id: "agent.new", title: "New agent…", short: "new", group: "Agent", keys: ["ctrl+o", "n", "space a a"], inComposer: true,
    run: (c) => (selection(c).workspace ? c.ui.actions.openModal({ kind: "newAgent" }) : openAddFolder(c, true)) },
  { id: "agent.import", title: "Import session…", short: "import session", group: "Agent", keys: ["I", "space a i"], when: (c) => !!selection(c).hostId,
    run: (c) => c.ui.actions.openModal({ kind: "importSession" }) },
  { id: "agent.list", title: "Open another agent…", short: "sessions", group: "Agent", keys: ["space a s"],
    detail: (c) => {
      const { host, workspaceId } = selection(c);
      if (!host || !workspaceId) return undefined;
      const n = Object.values(host.agents).filter((a) => a.workspaceId === workspaceId && !a.archivedAt && !isDelegatedAgent(a)).length;
      return `${n} agent${n === 1 ? "" : "s"}`;
    },
    when: (c) => !!selection(c).workspaceId,
    run: (c) => c.ui.actions.openModal({ kind: "agents" }) },
  { id: "agent.cancel", title: "Stop the running turn", short: "stop", group: "Agent", keys: ["ctrl+x", "space a x"], inComposer: true,
    when: (c) => canStop(selection(c).agent),
    run: (c) => attempt(c, () => runtimeOf(c)!.cancel(selection(c).agentId!), "Stopped") },
  { id: "agent.subagents", title: "Subagents…", group: "Agent", keys: [], when: hasAgent,
    run: (c) => c.ui.actions.openModal({ kind: "subagents" }) },
  { id: "agent.cycleMode", title: "Next mode (the key works while writing)", short: "next mode", group: "Agent", keys: ["shift+tab"], inComposer: true, when: (c) => (selection(c).agent?.availableModes?.length ?? 0) > 1,
    run: (c) => {
      const { agent, agentId } = selection(c);
      const modes = agent!.availableModes!;
      const i = modes.findIndex((m) => m.id === agent!.currentModeId);
      const next = modes[(i + 1) % modes.length]!;
      return attempt(c, () => runtimeOf(c)!.setMode(agentId!, next.id), `Mode: ${next.label}`);
    } },
  { id: "agent.mode", title: "Change mode…", short: "agent mode", group: "Agent", keys: ["space a M"], when: hasAgent,
    detail: (c) => selection(c).agent?.availableModes?.find((m) => m.id === selection(c).agent?.currentModeId)?.label ?? selection(c).agent?.currentModeId ?? undefined,
    run: (c) => c.ui.actions.openModal({ kind: "mode" }) },
  { id: "agent.model", title: "Change model…", short: "model", group: "Agent", keys: ["M", "space a m"], when: hasAgent,
    detail: (c) => selection(c).agent?.model ?? undefined,
    run: (c) => c.ui.actions.openModal({ kind: "model" }) },
  { id: "agent.thinking", title: "Change thinking…", short: "thinking", group: "Agent", keys: ["space a t"], when: hasAgent,
    detail: (c) => {
      const id = selection(c).agent?.thinkingOptionId;
      return id && id !== "default" ? id : undefined;
    },
    run: (c) => c.ui.actions.openModal({ kind: "thinking" }) },
  { id: "usage.open", title: "Usage and limits…", short: "usage", group: "Agent", keys: ["space u"], when: (c) => !!selection(c).hostId,
    detail: (c) => {
      const { hostId, agentId } = selection(c);
      return usageLine(c.store.getState().usage[`${hostId}:${agentId}`]).map((p) => p.text).join(" · ") || undefined;
    },
    run: (c) => c.ui.actions.openModal({ kind: "usage" }) },
  { id: "agent.permissions", title: "Answer questions & review permissions", short: "answer", group: "Agent", keys: ["p", "space a p"],
    when: (c) => Object.values(selection(c).host?.agents ?? {}).some((a) => (a.pendingPermissions?.length ?? 0) > 0),
    run: (c) => c.ui.actions.openModal({ kind: "permissions" }) },
  { id: "agent.archive", title: "Archive agent…", group: "Agent", keys: ["space a A"], when: hasAgent, run: (c) => {
    const { hostId, agent, agentId } = selection(c);
    c.ui.actions.openModal({ kind: "confirm", title: "Archive agent?", body: `"${agent?.title || "Untitled agent"}" will be archived and its tab closed. You can still find it in Paseo Desktop.`, confirmLabel: "Archive", action: "agent.archive", payload: { hostId, agentId } });
  } },
  { id: "agent.cleanArchive", title: "Delete old archived agents…", short: "clean archive", group: "Agent", keys: ["space a D"],
    when: (c) => !!selection(c).hostId && c.settings.getState().settings.archiveDays > 0,
    detail: (c) => `after ${daysText(c.settings.getState().settings.archiveDays)}`,
    run: (c) => attempt(c, () => askToCleanArchive(c, selection(c).hostId!)) },
  // In the sidebar X archives the workspace under the cursor (see Sidebar), so it must not
  // also mean "delete this agent" there. In the side chat it is too close to x, which closes that.
  { id: "agent.delete", title: "Delete agent…", group: "Agent", keys: ["X"],
    when: (c) => hasAgent(c) && !["sidebar", "btwNormal"].includes(c.ui.getState().focus), run: confirmDeleteAgent },

  { id: "hosts.open", title: "Edit hosts…", group: "Hosts", keys: ["H", "space h h"], run: (c) => c.ui.actions.openModal({ kind: "hosts" }) },
  { id: "hosts.add", title: "Add host…", group: "Hosts", keys: ["space h a"], run: (c) => c.ui.actions.openModal({ kind: "addHost" }) },

  { id: "hosts.forget", title: "Forget this host's password on this device", short: "forget password", group: "Hosts", keys: ["space h f"],
    when: (c) => {
      const { hostId } = selection(c);
      return !!c.runtimes.hosts().find((h) => h.id === hostId)?.password;
    },
    run: (c) => {
      const { hostId } = selection(c);
      if (hostId) return attempt(c, () => c.runtimes.forgetPassword(hostId), "Password forgotten on this device");
    } },

  { id: "theme.open", title: "Change theme…", short: "colours", group: "Appearance", keys: ["T", "space c"], run: (c) => c.ui.actions.openModal({ kind: "settings", section: "appearance" }) },
  // A terminal sets its own text size; only the browser version can change it.
  ...(IS_WEB ? [
    { id: "text.smaller", title: "Smaller text", short: "smaller text", group: "Appearance", keys: ["space -"], run: (c) => changeTextSize(c, -1) },
    { id: "text.larger", title: "Larger text", short: "larger text", group: "Appearance", keys: ["space =", "space +"], run: (c) => changeTextSize(c, 1) },
  ] satisfies Command[] : []),
  { id: "transparency.toggle", title: "Toggle transparent background", group: "Appearance", keys: [], run: (c) => {
    const on = !c.settings.getState().settings.transparent;
    c.settings.actions.update({ transparent: on });
    c.ui.actions.toast(on ? "Transparent background" : "Solid background");
  } },
  { id: "hints.toggle", title: "Toggle key hints", group: "Appearance", keys: [], run: (c) => {
    c.settings.actions.update({ keyHints: !c.settings.getState().settings.keyHints });
  } },
  { id: "motion.toggle", title: "Toggle animations", group: "Appearance", keys: [], run: (c) => {
    const reduce = !c.settings.getState().settings.reduceMotion;
    c.settings.actions.update({ reduceMotion: reduce });
    c.ui.actions.toast(reduce ? "Animations off" : "Animations on");
  } },
];

/** View-local keys, documented in help but handled by the views themselves. */
export const LOCAL_KEYS: { group: string; keys: string; title: string }[] = [
  { group: "Sidebar", keys: "↑↓ j k", title: "Move" },
  { group: "Sidebar", keys: "⏎ / Space", title: "Open workspace · fold group" },
  { group: "Sidebar", keys: "a", title: "Archive workspace / remove project…" },
  { group: "Sidebar", keys: "X  a", title: "Archive the workspace…" },
  { group: "Sidebar", keys: "f  x", title: "Favourite · hide" },
  { group: "Sidebar", keys: "c", title: "Change the workspace's name…" },
  { group: "Sidebar", keys: "u  U", title: "Unhide · show or stop showing hidden workspaces" },
  { group: "Sidebar", keys: "r  R", title: "Mark as read · unread" },
  { group: "Sidebar", keys: "O", title: "Open in VS Code · Zed · Finder · GitHub…" },
  { group: "Sidebar", keys: "h l", title: "Fold / unfold" },
  { group: "Sidebar", keys: "s", title: "Group by project, status or nothing" },
  { group: "Tabs", keys: "`", title: "Last used tab" },
  { group: "Tabs", keys: "drag", title: "Move a tab to another place" },
  { group: "Tabs", keys: "right-click", title: "Rename an agent or terminal…" },
  { group: "Tabs", keys: "x", title: "Close tab (it keeps running)" },
  { group: "Terminal", keys: "i / ⏎", title: "Type in the terminal" },
  { group: "Terminal", keys: "^\\ ^N  or F2", title: "Stop typing in it" },
  { group: "Conversation", keys: "↑↓ j k  ^D ^U", title: "Move the cursor line · half a page" },
  { group: "Conversation", keys: "gg G", title: "Top (loads older) · bottom" },
  { group: "File", keys: "h j k l  0 ^ $", title: "Move · start and end of the line" },
  { group: "File", keys: "w b e  W B E", title: "Next, previous and end of a word" },
  { group: "File", keys: "f F t T  ;", title: "To a character in the line · again" },
  { group: "File", keys: "{ }  H M L", title: "Paragraphs · top, middle, bottom of the view" },
  { group: "File", keys: "zz zt zb  ^E ^Y", title: "Scroll around the cursor" },
  { group: "File", keys: "*  #", title: "Next / previous use of this word" },
  { group: "File", keys: "v  V", title: "Select characters · lines" },
  { group: "File", keys: "yy  yw  y$ …", title: "Copy a line, or up to a motion" },
  { group: "File", keys: "r  o", title: "HTML: page or source · open in a browser" },
  { group: "Move", keys: "5j", title: "A number repeats the next key, in lists too" },
  { group: "Move", keys: "v … y", title: "Select lines, then copy them" },
  { group: "Conversation", keys: "e  r", title: "Expand activity · show thoughts" },
  { group: "Panel", keys: "[ ]", title: "Files · Changes · PR tab" },
  { group: "Panel", keys: "⏎  h l  .  r", title: "Files: open · fold · dotfiles · refresh" },
  { group: "Panel", keys: "⏎  m", title: "Changes: open diff · what to compare" },
  { group: "Panel", keys: "o  ⏎", title: "PR: open in browser · create" },
  { group: "Sidebar", keys: "m  right-click", title: "Menu: new agent · archive · copy path" },
  { group: "Composer", keys: "⏎  ⌥⏎ / ^J", title: "Send · new line" },
  { group: "Composer", keys: "↑ ↓", title: "Earlier / later prompt (↑ in an empty box)" },
  { group: "Composer", keys: "@", title: "Reference a file: ↑↓ pick, tab / ⏎ complete" },
  { group: "Side chat", keys: "B", title: "Show / hide; ask follow-ups there" },
  { group: "Side chat", keys: "Esc", title: "Stop typing · again: back to the conversation" },
  { group: "Side chat", keys: "x", title: "Close it, when not typing" },
  { group: "Side chat", keys: "i / ⏎", title: "Type in it" },
  { group: "Composer", keys: "Esc", title: "Leave the composer" },
];

/** Defaults overridden by settings.keymap. */
export function resolveCommands(keymap: Record<string, string[]>): Command[] {
  return COMMANDS.map((c) => (keymap[c.id] ? { ...c, keys: keymap[c.id]! } : c));
}
