// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { useKeyboard } from "@opentui/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { sideChatClosed } from "../../keyboard/commands";
import { runCommand, viewShouldIgnore } from "../../keyboard/dispatch";
import { listMove } from "../../keyboard/motions";
import { useApp, useUi } from "../../stores/context";
import { layoutOf, tabsKey } from "../../stores/ui";
import { useTheme } from "../../theme/theme";
import { COMPACT_COLS } from "../../util/touch";
import { ActionList } from "../ActionList";
import { useActions } from "../use-actions";
import { pickerChoices } from "./AgentPicker";
import { LeafPane } from "./LeafPane";
import { closeTab } from "./close-tab";
import * as L from "./layout-model";
import { defaultTabs, tabAlive } from "./open-tabs";
import * as T from "./tabs-model";
import { useSelectedWorkspace } from "./use-workspace";

const NONE: string[] = [];
/** Keys closer together than this come from one that is held down. */
const HELD_MS = 100;
/** A held key waits longer than that before it first repeats. */
const HOLD_MS = 600;
const START = [{ id: "workspace.new", title: "New workspace" }, { id: "workspace.open", title: "Add a folder" }, { id: "agent.import", title: "Import session" }, { id: "jump.open", title: "Jump to anything" }, { id: "hosts.open", title: "Edit hosts" }];

/** The selected workspace's splits, and the keys that act on tabs. */
export function WorkspacePane({ width, height }: { width: number; height: number }) {
  const t = useTheme();
  const app = useApp();
  const { ui, store } = app;
  const { host, workspace, key, tabs, agents } = useSelectedWorkspace();
  const start = useActions(START);
  const agentsLoaded = !!host?.loaded.agents;
  const pickerOpen = useUi((s) => s.pickerOpen);
  const saved = useUi((s) => (key ? s.layouts[key] : undefined));
  const layout = useMemo(() => (key ? layoutOf(ui.getState(), key) : null), [key, saved, tabs]);
  const [pickerCursor, setPickerCursor] = useState(0);
  const picking = pickerOpen || tabs.tabs.length === 0;

  // The same tabs Paseo shows: every live agent and terminal here, minus what was closed on this device.
  const closed = useUi((s) => (key ? s.closedTabs[key] : undefined)) ?? NONE;
  useEffect(() => {
    if (!key || !host || !workspace || !agentsLoaded) return;
    const open = defaultTabs(host, workspace.id);
    // Agents come newest first, so this is the latest one that has a tab.
    const prefer = agents.find((x) => open.includes(x.id) && !closed.includes(x.id))?.id;
    ui.actions.syncTabs(key, { alive: (id) => tabAlive(host, workspace.id, id), open, closed, prefer });
  }, [key, host?.agents, host?.terminals, agentsLoaded, host?.loaded.terminals, closed]);

  const lastClose = useRef(0);
  useEffect(() => setPickerCursor(0), [key, picking]);
  const cursorRef = useRef(pickerCursor);
  cursorRef.current = pickerCursor;

  useKeyboard((k) => {
    if (viewShouldIgnore(k)) return;
    // Read live state: keys can arrive faster than React re-renders (e.g. Enter then o).
    const u = ui.getState();
    const hostId = store.getState().activeHostId;
    const wsId = hostId ? u.selectedWorkspace[hostId] : undefined;
    if (u.focus !== "main" || !hostId || !wsId) return;
    const key = tabsKey(hostId, wsId);
    const tab = (fn: (s: T.WorkspaceTabs) => T.WorkspaceTabs) => {
      ui.actions.updateTabs(key, fn);
      ui.actions.setPickerOpen(false);
    };
    const now = u.tabs[key];
    const pickerVisible = u.pickerOpen || (now?.tabs.length ?? 0) === 0;

    if (k.meta || k.option) {
      // Alt+3 for the third tab, where the system leaves Alt alone.
      const digit = /^[1-9]$/.test(k.name) ? Number(k.name) - 1 : -1;
      if (digit >= 0) return tab((s) => T.selectTabIndex(s, digit));
    }
    if (k.ctrl && k.name === "pagedown") return tab((s) => T.cycleTab(s, 1));
    if (k.ctrl && k.name === "pageup") return tab((s) => T.cycleTab(s, -1));
    if (k.name === "`") return tab(T.previousTab);

    if (pickerVisible) {
      const list = pickerChoices(store.getState().hosts[hostId], wsId);
      const to = listMove(k, cursorRef.current, Math.max(0, list.length - 1), height);
      if (to !== null) return setPickerCursor(to);
      if ((k.name === "return" || k.name === "enter") && list[cursorRef.current]) return ui.actions.showTab(key, list[cursorRef.current]!);
      if (k.name === "escape") {
        if (now?.tabs.length) return ui.actions.setPickerOpen(false);
        return ui.actions.setFocus("sidebar");
      }
      return;
    }
    if (k.name === "x") {
      // Held down it would go on to archive the next agent, and the next. Not every terminal marks a repeat.
      const held = k.repeated || Date.now() - lastClose.current < HELD_MS || Date.now() - sideChatClosed.at < HOLD_MS;
      lastClose.current = Date.now();
      return held ? undefined : closeTab(app, hostId, wsId);
    }
  });

  if (!workspace || !host || !key || !layout) {
    return (
      <box width={width} height={height} backgroundColor={t.bg} alignItems="center" justifyContent="center" flexDirection="column" onMouseDown={() => ui.actions.setFocus("main")}>
        <text fg={t.muted}>{"Select a workspace"}</text>
        <box height={1} />
        <ActionList actions={start} onRun={runCommand} />
      </box>
    );
  }

  const common = { layoutKey: key, host, workspaceId: workspace.id, agents, pickerCursor };
  const all = L.leaves(layout.root);
  const one = L.focusedLeaf(layout);
  // Narrow screens show the focused split alone, with everyone's tabs in one strip.
  if (all.length === 1 || layout.zoom || width < COMPACT_COLS) {
    const strip = width < COMPACT_COLS && all.length > 1 ? [...new Set(all.flatMap((x) => x.tabs.tabs))] : undefined;
    return <LeafPane {...common} leaf={one} strip={strip} width={width} height={height} focused divided={false} />;
  }

  const draw = (node: L.LayoutNode, w: number, h: number): React.ReactNode => {
    if (node.type === "leaf") return <LeafPane key={node.id} {...common} leaf={node} width={w} height={h} focused={node.id === layout.focus} divided />;
    const { a, b } = L.splitSizes(node, w, h);
    return (
      <box key={node.id} width={w} height={h} flexShrink={0} flexDirection={node.dir === "row" ? "row" : "column"}>
        {draw(node.a, a.width, a.height)}
        {node.dir === "row" ? <SplitDivider layoutKey={key} split={node} size={w} height={h} /> : null}
        {draw(node.b, b.width, b.height)}
      </box>
    );
  };
  return <box width={width} height={height} flexShrink={0}>{draw(layout.root, width, height)}</box>;
}

/** The column between two splits; drag it to resize them. */
function SplitDivider({ layoutKey, split, size, height }: { layoutKey: string; split: L.Split; size: number; height: number }) {
  const t = useTheme();
  const { ui } = useApp();
  const start = useRef<{ x: number; ratio: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const stop = () => {
    start.current = null;
    setDragging(false);
  };
  return (
    <box id={`split-${split.id}`} width={1} height={height} flexShrink={0} backgroundColor={dragging ? t.accent : t.panel}
      onMouseDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        start.current = { x: e.x, ratio: split.ratio };
      }}
      onMouseDrag={(e) => {
        if (!start.current) return;
        setDragging(true);
        const ratio = start.current.ratio + (e.x - start.current.x) / Math.max(1, size);
        ui.actions.updateLayout((l) => L.setRatio(l, split.id, ratio), layoutKey);
      }}
      onMouseUp={stop}
      onMouseDragEnd={stop} />
  );
}
