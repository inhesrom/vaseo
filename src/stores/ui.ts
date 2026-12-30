// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { createStore } from "zustand/vanilla";
import * as L from "../ui/workspace/layout-model";
import * as T from "../ui/workspace/tabs-model";
import { recordPrompt, type Histories } from "../ui/agent/history";
import type { Draft } from "../ui/new-workspace/run";
import { emptyMemory, type WorkspaceMemory } from "../ui/new-workspace/model";
import type { SetupJob } from "../ui/local-setup/run";
import type { ClipboardImage } from "../util/clipboard-image";

/** Where a new agent should run: a workspace that may not be selected (or even loaded) yet. */
export interface AgentTarget {
  hostId: string;
  workspaceId: string;
  cwd: string;
  /** Shown in the dialog's title; the folder's name. */
  label: string;
}

/** "btw" is typing in the side chat; "btwNormal" is having it selected, as "main" is to "composer". */
export type FocusArea = "sidebar" | "panel" | "main" | "composer" | "terminal" | "btw" | "btwNormal";

/** The throwaway agent holding one side conversation (keyed by the agent it was forked from). */
export interface BtwSession {
  hostId: string;
  agentId: string;
}

/** Tabs of the right-hand panel: the file tree, the changes (as per the PR), the PR itself. */
export type PanelTab = "files" | "changes" | "pr";
export const PANEL_TABS: PanelTab[] = ["files", "changes", "pr"];

/** What a sidebar row's context menu is about. */
export type SidebarMenuTarget =
  | { kind: "workspace"; workspaceId: string }
  | { kind: "project"; projectId: string; /** The same project on other hosts. */ also?: { hostId: string; projectId: string }[] };

/** At most one modal is open; it owns all keyboard input while open. */
export type Modal =
  | { kind: "palette" }
  | { kind: "help" }
  | { kind: "newAgent"; target?: AgentTarget }
  /** Lists the open workspace's sessions, or the whole host's when there is none or it is to be a new one. */
  | { kind: "importSession"; hostId?: string; newWorkspace?: boolean }
  | { kind: "permissions" }
  | { kind: "hosts" }
  | { kind: "groupBy" }
  | { kind: "addHost" }
  | { kind: "editHost"; id: string }
  /** Installs and starts Paseo on the machine vaseo runs on, whose host may not be saved yet. `back` is what opened it. */
  | { kind: "localSetup"; hostId: string; back?: Modal }
  | { kind: "archiveWorkspace" }
  | { kind: "removeProject" }
  | { kind: "settings"; section?: string; row?: string }
  | { kind: "keys"; command: string }
  | { kind: "sidebarMenu"; hostId: string; target: SidebarMenuTarget; /** Screen cell the menu opens at. */ x: number; y: number }
  | { kind: "openIn"; hostId: string; workspaceId: string }
  | { kind: "renameWorkspace"; hostId: string; workspaceId: string }
  | { kind: "renameTab"; hostId: string; tab: string }
  | { kind: "jump"; only?: "files" | "tabs" }
  | { kind: "prompt"; prompt: ":" | "/" | "grep" }
  /** What it holds is in `newWorkspace`, so work can go on with the dialog closed. */
  | { kind: "newWorkspace"; pick?: "project" | "folder"; /** Choosing the folder is all there is to do. */ quick?: boolean }
  | { kind: "password"; hostId: string; refused: boolean; back?: Modal }
  | { kind: "text"; text: string }
  | { kind: "model" }
  | { kind: "mode" }
  | { kind: "thinking" }
  | { kind: "agents" }
  | { kind: "usage" }
  | { kind: "subagents" }
  | { kind: "confirm"; title: string; body: string; confirmLabel: string; action: string; payload?: unknown };

export interface Toast {
  id: number;
  text: string;
  kind: "info" | "success" | "error";
}

export interface UiState {
  focus: FocusArea;
  sidebarVisible: boolean;
  /** Collapsed sidebar groups: `${hostId}:${projectId}`, or a status (see sidebar model). */
  collapsed: Record<string, true>;
  /** Sidebar cursor row key (see sidebar model). */
  cursor: string | null;
  /** Workspace shown in the main pane, per host. */
  selectedWorkspace: Record<string, string | undefined>;
  /** Host whose workspace is on screen (mirrors the session store's active host). */
  viewHost: string | null;
  /** Splits per workspace, keyed like `tabs`. Missing means one undivided pane. */
  layouts: Record<string, L.Layout>;
  /** Tabs of the focused split, per workspace; always the same as in `layouts`. Keyed by tabsKey(hostId, workspaceId). */
  tabs: Record<string, T.WorkspaceTabs>;
  /** Tabs closed on this device, so they are not opened again from the daemon's list. Keyed like `tabs`. */
  closedTabs: Record<string, string[]>;
  /** Main pane shows the agent picker instead of the active tab. */
  pickerOpen: boolean;
  modal: Modal | null;
  /** The New workspace form, also while it works with the dialog closed. */
  newWorkspace: Draft | null;
  /** Paseo being set up on this machine, or why that failed. */
  localSetup: SetupJob | null;
  workspaceMemory: WorkspaceMemory;
  toasts: Toast[];
  /** Keys typed so far of a count or sequence, as they are written in key settings. */
  pendingKeys: string[];
  visual: VisualState | null;
  /** Last thing searched for with /, and where it is up to ("3/12"). */
  search: { query: string; at: string | null } | null;
  /** Unsent composer text per agent, so switching tabs keeps drafts. */
  drafts: Record<string, string>;
  /** Prompts sent to each agent, keyed like `drafts`; Up in an empty box walks them. */
  history: Histories;
  /** The Files / Changes / PR panel is open. */
  panelOpen: boolean;
  /** There is room for it; a narrow terminal leaves it out. */
  panelFits: boolean;
  /** The side conversation ("/btw") shows on the left of the chat. */
  btwOpen: boolean;
  /** There is an agent and room to show the side chat beside it. */
  btwFits: boolean;
  /** Side conversations, keyed by the main agent's `${hostId}:${agentId}`. */
  btwSessions: Record<string, BtwSession>;
  /** Unsent side-chat text per main agent key. */
  btwDrafts: Record<string, string>;
  /** Images pasted into a message, per agent key; sent with the next message. */
  images: Record<string, ClipboardImage[]>;
  panelTab: PanelTab;
  /** File whose diff is in the open tab. Derived from the tabs; change it with setDiffPath. */
  diffPath: string | null;
  /** File in the open tab. Derived from the tabs; change it with setFilePath. */
  filePath: string | null;
  /** Line to go to in a file that was just opened, from 1. */
  fileLine: { path: string; line: number } | null;
  /** Files tab: show dotfiles (Desktop's eye toggle). */
  showHidden: boolean;
  /** Expanded directories in the Files tab, `${hostId}:${workspaceId}:${path}`. */
  expanded: Record<string, true>;
  /** Workspaces taken out of the sidebar, keyed like `tabs` (local only: the daemon still has them). */
  hiddenWorkspaces: Record<string, true>;
  /** Show the hidden workspaces again (dimmed). */
  showHiddenWorkspaces: boolean;
}

/** Lines selected in Visual mode, counted from the top of the content. */
export interface VisualState {
  anchor: number;
  cursor: number;
  /** In a file: the columns too, whether it selects characters or whole lines, and the column j and k keep to. */
  anchorCol?: number;
  col?: number;
  chars?: boolean;
  want?: number;
}

export const tabsKey = (hostId: string, workspaceId: string) => `${hostId}:${workspaceId}`;

/** The subset of UI state saved to state.json. */
export type PersistedUi = Pick<
  UiState,
  "collapsed" | "selectedWorkspace" | "tabs" | "layouts" | "closedTabs" | "sidebarVisible" | "panelOpen" | "history" | "hiddenWorkspaces" | "showHiddenWorkspaces" | "workspaceMemory"
>;

/** A workspace's splits, with the focused one's current tabs. */
export function layoutOf(s: Pick<UiState, "layouts" | "tabs">, key: string): L.Layout {
  const tabs = s.tabs[key] ?? T.emptyTabs();
  const l = s.layouts[key];
  if (!l) return L.single(tabs);
  return L.focusedLeaf(l).tabs === tabs ? l : L.withTabs(l, l.focus, tabs);
}

/** Key of the workspace on screen. */
export const viewKey = (s: Pick<UiState, "viewHost" | "selectedWorkspace">) => {
  const id = s.viewHost ? s.selectedWorkspace[s.viewHost] : undefined;
  return s.viewHost && id ? tabsKey(s.viewHost, id) : null;
};

/** The open tab, for code that only cares about viewers. */
function viewers(s: UiState): Pick<UiState, "diffPath" | "filePath"> {
  const key = viewKey(s);
  const id = key && !s.pickerOpen ? s.tabs[key]?.active : null;
  const tab = id ? L.parseTab(id) : null;
  return { diffPath: tab?.kind === "diff" ? tab.ref : null, filePath: tab?.kind === "file" ? tab.ref : null };
}

/** Puts a changed layout back, keeping `tabs` and the closed list in step. */
function commit(s: UiState, key: string, layout: L.Layout): Partial<UiState> {
  const open = new Set(L.leaves(layout.root).flatMap((x) => x.tabs.tabs));
  const closed = s.closedTabs[key];
  const still = closed?.filter((id) => !open.has(id));
  return {
    layouts: { ...s.layouts, [key]: layout },
    tabs: { ...s.tabs, [key]: L.focusedLeaf(layout).tabs },
    // Opening a tab again takes it off the closed list.
    ...(closed && still!.length !== closed.length ? { closedTabs: { ...s.closedTabs, [key]: still! } } : {}),
  };
}

export const panelShown = (s: Pick<UiState, "panelOpen" | "panelFits">) => s.panelOpen && s.panelFits;
export const btwShown = (s: Pick<UiState, "btwOpen" | "btwFits">) => s.btwOpen && s.btwFits;
/** The panes on screen, from left to right. */
export function panesShown(s: UiState, panelSide: "left" | "right"): FocusArea[] {
  const panel: FocusArea[] = panelShown(s) ? ["panel"] : [];
  return [
    ...(s.sidebarVisible ? (["sidebar"] as const) : []),
    ...(panelSide === "left" ? panel : []),
    ...(btwShown(s) ? (["btwNormal"] as const) : []),
    "main",
    ...(panelSide === "right" ? panel : []),
  ];
}
const inBtw = (focus: FocusArea) => focus === "btw" || focus === "btwNormal";

let toastSeq = 0;

export function createUiStore(initial: Partial<PersistedUi> = {}) {
  const store = createStore<UiState>()(() => ({
    focus: "sidebar",
    sidebarVisible: true,
    collapsed: {},
    cursor: null,
    selectedWorkspace: {},
    viewHost: null,
    layouts: {},
    tabs: {},
    closedTabs: {},
    pickerOpen: false,
    modal: null,
    newWorkspace: null,
    localSetup: null,
    workspaceMemory: emptyMemory(),
    toasts: [],
    pendingKeys: [],
    visual: null,
    search: null,
    drafts: {},
    history: {},
    panelOpen: false,
    panelFits: true,
    btwOpen: false,
    btwFits: true,
    btwSessions: {},
    btwDrafts: {},
    images: {},
    panelTab: "files",
    diffPath: null,
    filePath: null,
    fileLine: null,
    showHidden: true,
    expanded: {},
    hiddenWorkspaces: {},
    showHiddenWorkspaces: false,
    ...initial,
  }));
  const set = (change: Partial<UiState> | ((s: UiState) => Partial<UiState> | UiState)) =>
    store.setState((s) => {
      const part = typeof change === "function" ? change(s) : change;
      if (part === s) return s;
      // A selection belongs to what it was made in.
      const left = s.visual && !("visual" in part) && (("focus" in part && part.focus !== s.focus) || "tabs" in part || "selectedWorkspace" in part || !!part.modal);
      return { ...part, ...(left ? { visual: null } : {}), ...viewers({ ...s, ...part }) };
    });
  /** Changes one workspace's splits; an unchanged layout does not notify. */
  const change = (key: string | null, fn: (l: L.Layout) => L.Layout, extra: Partial<UiState> = {}) =>
    set((s) => {
      if (!key) return s;
      const prev = layoutOf(s, key);
      const next = fn(prev);
      return next === prev ? (Object.keys(extra).length ? extra : s) : { ...commit(s, key, next), ...extra };
    });
  const here = () => viewKey(store.getState());
  /** Shows a diff or file in the focused split; a second one takes the first one's tab. */
  const view = (kind: "diff" | "file", path: string | null) =>
    change(here(), (l) => {
      const leaf = L.focusedLeaf(l);
      const active = leaf.tabs.active;
      const same = !!active && L.parseTab(active).kind === kind;
      if (path === null) return same ? L.updateLeaf(l, leaf.id, (t) => T.closeTab(t)) : l;
      const id = L.tabId(kind, path);
      return L.updateLeaf(l, leaf.id, (t) => (same && !t.tabs.includes(id) ? T.replaceTab(t, active!, id) : T.openTab(t, id, { after: "active" })));
    }, path === null ? {} : { pickerOpen: false });
  const actions = {
    setFocus: (focus: FocusArea) => set({ focus }),
    /** Opens (or keeps open) the side chat and puts the cursor in it. */
    openBtw: () => set((s) => ({ btwOpen: true, focus: s.btwFits ? "btw" : s.focus })),
    /** Opens the side chat and puts the cursor in it; closing gives the focus back to the chat. */
    toggleBtw: () =>
      set((s) =>
        s.btwOpen
          ? { btwOpen: false, focus: inBtw(s.focus) || s.focus === "composer" ? "main" : s.focus }
          : { btwOpen: true, focus: s.btwFits ? "btw" : s.focus },
      ),
    /** Keys must not go to a side chat that is no longer on screen. */
    setBtwFits: (btwFits: boolean) =>
      set((s) => (s.btwFits === btwFits ? s : { btwFits, focus: !btwFits && inBtw(s.focus) ? "main" : s.focus })),
    setBtwSession: (key: string, session: BtwSession | null) =>
      set((s) => {
        if (!session) {
          if (!s.btwSessions[key]) return s;
          const { [key]: _, ...btwSessions } = s.btwSessions;
          return { btwSessions };
        }
        return { btwSessions: { ...s.btwSessions, [key]: session } };
      }),
    /** Pasted screenshots wait here until the message goes out (at most 4). */
    attachImage: (key: string, image: ClipboardImage) =>
      set((s) => {
        const list = s.images[key] ?? [];
        if (list.length >= 4) return s;
        return { images: { ...s.images, [key]: [...list, image] } };
      }),
    dropImages: (key: string) =>
      set((s) => {
        if (!s.images[key]) return s;
        const { [key]: _, ...images } = s.images;
        return { images };
      }),
    setBtwDraft: (key: string, text: string) =>
      set((s) => {
        if ((s.btwDrafts[key] ?? "") === text) return s;
        const { [key]: _, ...rest } = s.btwDrafts;
        return { btwDrafts: text ? { ...rest, [key]: text } : rest };
      }),
    /** Tab order follows the screen. A step of -1 goes back. */
    cycleFocus: (panelSide: "left" | "right" = "right", step: 1 | -1 = 1) =>
      set((s) => {
        if (s.focus === "composer") return { focus: "main" };
        const order = panesShown(s, panelSide);
        const i = Math.max(0, order.indexOf(s.focus));
        return { focus: order[(i + step + order.length) % order.length] ?? "main" };
      }),
    /** Opens or closes the panel; opening focuses it, closing drops any diff/file view. */
    togglePanel: () =>
      set((s) =>
        s.panelOpen
          ? { panelOpen: false, focus: s.focus === "panel" ? "main" : s.focus }
          : { panelOpen: true, focus: "panel" },
      ),
    setPanelFits: (panelFits: boolean) => set((s) => (s.panelFits === panelFits ? s : { panelFits })),
    /** Shows one tab (opening the panel if needed) and focuses it. */
    openPanel: (panelTab: PanelTab) => set({ panelOpen: true, panelTab, focus: "panel" }),
    setPanelTab: (panelTab: PanelTab) => set({ panelTab }),
    /** The main pane shows one thing at a time: a diff, a file, or the conversation. */
    setDiffPath: (path: string | null) => view("diff", path),
    setFilePath: (path: string | null) => view("file", path),
    /** Opens a file, at a line when one is given. */
    openFile: (path: string, line?: number) => {
      set({ fileLine: line ? { path, line } : null });
      view("file", path);
    },
    fileLineShown: () => set({ fileLine: null }),
    toggleHidden: () => set((s) => ({ showHidden: !s.showHidden })),
    toggleExpanded: (key: string, expanded?: boolean) =>
      set((s) => {
        const open = !!s.expanded[key];
        const next = expanded ?? !open;
        if (next === open) return s;
        const { [key]: _, ...rest } = s.expanded;
        return { expanded: next ? { ...rest, [key]: true } : rest };
      }),
    openModal: (modal: Modal) => set({ modal }),
    closeModal: () => set({ modal: null }),
    setLocalSetup: (localSetup: SetupJob | null) => set({ localSetup }),
    setNewWorkspace: (newWorkspace: Draft | null) => set({ newWorkspace }),
    updateNewWorkspace: (change: Partial<Draft>) => set((s) => (s.newWorkspace ? { newWorkspace: { ...s.newWorkspace, ...change } } : s)),
    rememberWorkspace: (change: Partial<WorkspaceMemory>) =>
      set((s) => ({ workspaceMemory: { into: { ...s.workspaceMemory.into, ...change.into }, workIn: { ...s.workspaceMemory.workIn, ...change.workIn }, agent: { ...s.workspaceMemory.agent, ...change.agent } } })),
    toast: (text: string, kind: Toast["kind"] = "info", ttlMs = 3500) => {
      const id = ++toastSeq;
      set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, kind }] }));
      setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), ttlMs);
    },
    setDraft: (agentKey: string, text: string) =>
      set((s) => {
        if ((s.drafts[agentKey] ?? "") === text) return s;
        const { [agentKey]: _, ...rest } = s.drafts;
        return { drafts: text ? { ...rest, [agentKey]: text } : rest };
      }),
    recordPrompt: (agentKey: string, text: string) =>
      set((s) => {
        const history = recordPrompt(s.history, agentKey, text);
        return history === s.history ? s : { history };
      }),
    toggleSidebar: () =>
      set((s) => ({ sidebarVisible: !s.sidebarVisible, focus: s.sidebarVisible ? "main" : "sidebar" })),
    setCursor: (cursor: string | null) => set({ cursor }),
    toggleCollapsed: (key: string, collapsed?: boolean) =>
      set((s) => {
        const isCollapsed = !!s.collapsed[key];
        const next = collapsed ?? !isCollapsed;
        if (next === isCollapsed) return s;
        const { [key]: _, ...rest } = s.collapsed;
        return { collapsed: next ? { ...rest, [key]: true } : rest };
      }),
    selectWorkspace: (hostId: string, workspaceId: string) =>
      set((s) => ({ selectedWorkspace: { ...s.selectedWorkspace, [hostId]: workspaceId }, viewHost: s.viewHost ?? hostId, pickerOpen: false })),
    setViewHost: (viewHost: string | null) => set((s) => (s.viewHost === viewHost ? s : { viewHost })),
    /**
     * Takes a workspace out of the sidebar. Hiding the one on screen moves to `fallback`
     * (or nothing) so the main pane never shows a workspace the sidebar calls hidden.
     */
    hideWorkspace: (hostId: string, workspaceId: string, fallback?: string) =>
      set((s) => {
        const key = tabsKey(hostId, workspaceId);
        const hiddenWorkspaces = { ...s.hiddenWorkspaces, [key]: true as const };
        if (s.selectedWorkspace[hostId] !== workspaceId) return { hiddenWorkspaces };
        return { hiddenWorkspaces, selectedWorkspace: { ...s.selectedWorkspace, [hostId]: fallback } };
      }),
    showWorkspace: (key: string) =>
      set((s) => {
        if (!s.hiddenWorkspaces[key]) return s;
        const { [key]: _, ...hiddenWorkspaces } = s.hiddenWorkspaces;
        return { hiddenWorkspaces };
      }),
    toggleHiddenWorkspaces: () => set((s) => ({ showHiddenWorkspaces: !s.showHiddenWorkspaces })),
    forgetWorkspace: (hostId: string, workspaceId: string) =>
      set((s) => {
        const key = tabsKey(hostId, workspaceId);
        const { [key]: _tabs, ...tabs } = s.tabs;
        const { [key]: _layout, ...layouts } = s.layouts;
        const { [key]: _hidden, ...hiddenWorkspaces } = s.hiddenWorkspaces;
        if (s.selectedWorkspace[hostId] !== workspaceId) return { tabs, layouts, hiddenWorkspaces };
        const { [hostId]: _selected, ...selectedWorkspace } = s.selectedWorkspace;
        return { tabs, layouts, hiddenWorkspaces, selectedWorkspace };
      }),
    /** Applies a pure tab transition to the focused split; no-op transitions don't notify. */
    updateTabs: (key: string, fn: (t: T.WorkspaceTabs) => T.WorkspaceTabs) => change(key, (l) => L.updateLeaf(l, l.focus, fn)),
    /** Changes the splits of a workspace (the one on screen by default). */
    updateLayout: (fn: (l: L.Layout) => L.Layout, key: string | null = here()) => change(key, fn, { pickerOpen: false }),
    /** Brings every split in line with what exists on the daemon. */
    syncTabs: (key: string, input: Parameters<typeof T.reconcileTabs>[1]) =>
      change(key, (l) => {
        const pruned = L.pruneLayout(l, input.alive);
        const elsewhere = new Set(L.leaves(pruned.root).flatMap((x) => (x.id === pruned.focus ? [] : x.tabs.tabs)));
        return L.updateLeaf(pruned, pruned.focus, (t) => T.reconcileTabs(t, { ...input, open: input.open.filter((id) => !elsewhere.has(id)) }));
      }),
    /** Shows a tab where it already is, or opens it in the focused split. */
    showTab: (key: string, id: string) => change(key, (l) => L.revealTab(l, id) ?? L.updateLeaf(l, l.focus, (t) => T.openTab(t, id, { after: "active" })), { pickerOpen: false }),
    /** Closes a tab here only: the agent or terminal keeps running. See ui/workspace/close-tab for what closing means. */
    closeTab: (key: string, id?: string, leafId?: string) =>
      set((s) => {
        const prev = layoutOf(s, key);
        const leaf = (leafId && L.findLeaf(prev, leafId)) || L.focusedLeaf(prev);
        const target = id ?? leaf.tabs.active;
        if (!target || !leaf.tabs.tabs.includes(target)) return s;
        const next = L.updateLeaf(prev, leaf.id, (t) => T.closeTab(t, target));
        const part = commit(s, key, next);
        const { kind } = L.parseTab(target);
        const still = L.leaves(next.root).some((x) => x.tabs.tabs.includes(target));
        if (still || (kind !== "agent" && kind !== "terminal")) return part;
        const closed = [...(s.closedTabs[key] ?? []).filter((x) => x !== target), target].slice(-200);
        return { ...part, closedTabs: { ...s.closedTabs, [key]: closed } };
      }),
    /** Takes one tab off the closed list; it shows again if its subject is still there. */
    forgetClosed: (key: string, id: string) =>
      set((s) => (s.closedTabs[key]?.includes(id) ? { closedTabs: { ...s.closedTabs, [key]: s.closedTabs[key].filter((x) => x !== id) } } : s)),
    reopenTabs: (key: string) =>
      set((s) => {
        const { [key]: _, ...closedTabs } = s.closedTabs;
        return { closedTabs };
      }),
    setPendingKeys: (pendingKeys: string[]) => set((s) => (s.pendingKeys.join(" ") === pendingKeys.join(" ") ? s : { pendingKeys })),
    setVisual: (visual: VisualState | null) => set({ visual }),
    setSearch: (search: UiState["search"]) => set({ search }),
    setPickerOpen: (pickerOpen: boolean) => set({ pickerOpen }),
  };
  return Object.assign(store, { actions });
}

export type UiStore = ReturnType<typeof createUiStore>;
