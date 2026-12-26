import { useKeyboard } from "@opentui/react";
import { count } from "../../keyboard/motions";
import { runCommand, viewShouldIgnore } from "../../keyboard/dispatch";
import { confirmArchiveWorkspace, confirmRemoveProject } from "../../keyboard/commands";
import { TextAttributes, type MouseEvent } from "@opentui/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { useActiveHost, useApp, useSession, useUi } from "../../stores/context";
import { useTheme } from "../../theme/theme";
import { isVersionSkewed } from "../../paseo/host-runtime";
import { buildSidebarRows, moveCursor, resolveCursor, type SidebarRow } from "./model";
import { workspaceStatusGlyph } from "../status";
import { ActionList } from "../ActionList";
import { padEnd, truncate } from "../text";
import { useActions } from "../use-actions";
import { placeRows, scrollToShow, type PlacedRow } from "./layout";
import { Shimmer, Skeleton, SpinnerSpan } from "../motion/Motion";
import type { SidebarMenuTarget } from "../../stores/ui";
import { COMPACT_COLS, TOUCH } from "../../util/touch";
import { hideWorkspace, setFavourite, type WorkspaceCtx } from "./workspace-actions";

export const SIDEBAR_MAX_WIDTH = 38;
/** Up to 36 columns, but never more than ~40% of a narrow terminal. */
export const sidebarWidth = (terminalWidth: number) => Math.max(22, Math.min(SIDEBAR_MAX_WIDTH, Math.floor(terminalWidth * 0.4)));

const ADD_HOST = [{ id: "hosts.add", title: "Add a host" }];
const ADD_FOLDER = [{ id: "workspace.open", title: "Add a folder" }];

export function Sidebar({ height, width }: { height: number; width: number }) {
  const t = useTheme();
  const { ui, store, runtimes } = useApp();
  const host = useActiveHost();
  const focused = useUi((s) => s.focus === "sidebar");
  const collapsed = useUi((s) => s.collapsed);
  const hidden = useUi((s) => s.hiddenWorkspaces);
  const showHiddenWorkspaces = useUi((s) => s.showHiddenWorkspaces);
  const addHost = useActions(ADD_HOST);
  const addFolder = useActions(ADD_FOLDER);
  const cursorRaw = useUi((s) => s.cursor);
  const selected = useUi((s) => (host ? s.selectedWorkspace[host.config.id] : undefined));

  const rows = useMemo(
    () =>
      host
        ? buildSidebarRows({
            hostId: host.config.id,
            projects: host.projects,
            workspaces: host.workspaces,
            agents: host.agents,
            collapsed,
            hidden,
            showHiddenWorkspaces,
          })
        : [],
    [host?.config.id, host?.projects, host?.workspaces, host?.agents, collapsed, hidden, showHiddenWorkspaces],
  );
  const cursor = resolveCursor(rows, cursorRaw);
  // Key handlers read live values: several keys can arrive before React re-renders.
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  useEffect(() => {
    if (cursor !== cursorRaw) ui.actions.setCursor(cursor);
  }, [cursor, cursorRaw]);

  // Line-based windowing (rows have different heights); keeps the cursor's row fully visible.
  // Padding + host header + spacer + a last blank line, and the host list when there are several.
  const others = useSession((x) => x.hostOrder.length) > 1 && height > 16;
  const hostRows = others ? Math.min(6, store.getState().hostOrder.length) * (TOUCH ? 2 : 1) + 2 : 0;
  const listHeight = Math.max(2, height - 4 - hostRows);
  const { placed, totalLines } = useMemo(() => placeRows(rows), [rows]);
  const [scroll, setScroll] = useState(0);
  const nextScroll = scrollToShow(placed, totalLines, cursor, scroll, listHeight);
  useEffect(() => {
    if (nextScroll !== scroll) setScroll(nextScroll);
  }, [nextScroll]);

  const activate = (row: SidebarRow, focusMain: boolean) => {
    const hostId = store.getState().activeHostId;
    if (!hostId) return;
    ui.actions.setCursor(row.key);
    if (row.kind === "project") ui.actions.toggleCollapsed(row.key);
    else {
      ui.actions.selectWorkspace(hostId, row.workspaceId);
      if (focusMain) ui.actions.setFocus("main");
    }
  };

  /** The row under the cursor's workspace, with the host the sidebar is showing. */
  const withRow = (row: SidebarRow, fn: (ctx: WorkspaceCtx, workspaceId: string) => void) => {
    const hostId = store.getState().activeHostId;
    if (hostId && row.kind === "workspace") fn({ ui, store, runtimes, hostId }, row.workspaceId);
  };

  const targetOf = (row: SidebarRow): SidebarMenuTarget =>
    row.kind === "project" ? { kind: "project", projectId: row.projectId } : { kind: "workspace", workspaceId: row.workspaceId };
  /** Opens the row's menu at a screen cell (the click, or just under the row for `m`). */
  const openMenu = (row: SidebarRow, x: number, y: number) => {
    const hostId = store.getState().activeHostId;
    if (!hostId) return;
    ui.actions.setFocus("sidebar");
    ui.actions.setCursor(row.key);
    ui.actions.openModal({ kind: "sidebarMenu", hostId, target: targetOf(row), x, y });
  };

  useKeyboard((k) => {
    if (viewShouldIgnore(k)) return;
    const hostId = store.getState().activeHostId;
    if (ui.getState().focus !== "sidebar" || !hostId) return;
    const rows = rowsRef.current;
    const cursor = resolveCursor(rows, ui.getState().cursor);
    const row = rows.find((r) => r.key === cursor);
    const move = (d: number) => ui.actions.setCursor(moveCursor(rows, ui.getState().cursor ?? cursor, d));
    switch (k.name) {
      case "a":
        if (!k.shift && !k.ctrl && !k.meta && !k.option && !k.super) {
          if (row?.kind === "workspace") confirmArchiveWorkspace({ ui, store }, hostId, row.workspaceId);
          if (row?.kind === "project") confirmRemoveProject({ ui, store }, hostId, row.projectId);
        }
        return;
      case "j":
      case "down":
        return move(count());
      case "k":
      case "up":
        return move(-count());
      case "pagedown":
        return move(Math.max(1, Math.floor(listHeight / 2)));
      case "pageup":
        return move(-Math.max(1, Math.floor(listHeight / 2)));
      case "g":
        return ui.actions.setCursor(k.shift ? rows.at(-1)?.key ?? null : rows[0]?.key ?? null);
      case "home":
        return ui.actions.setCursor(rows[0]?.key ?? null);
      case "end":
        return ui.actions.setCursor(rows.at(-1)?.key ?? null);
      case "f":
        return row && withRow(row, setFavourite);
      case "x":
        // X (shift) archives — the a key's confirm; plain x hides it from the list.
        if (k.shift) return row?.kind === "workspace" && row && confirmArchiveWorkspace({ ui, store }, hostId, row.workspaceId);
        return row && withRow(row, hideWorkspace);
      case "m": {
        const at = placed.find((p) => p.row.key === cursor);
        return row && at && openMenu(row, 3, 3 + at.top - nextScroll + (at.gapBefore ? 1 : 0) + at.height);
      }
      case "return":
      case "enter":
        return row && activate(row, true);
      case "l":
      case "right":
        if (row?.kind === "project") return ui.actions.toggleCollapsed(row.key, false);
        return row && activate(row, false);
      case "h":
      case "left":
        if (row?.kind === "project") return ui.actions.toggleCollapsed(row.key, true);
        if (row?.kind === "workspace") return ui.actions.setCursor(row.projectKey);
        return;
    }
  });

  const loading = host && !(host.loaded.projects && host.loaded.workspaces);
  const view = nextScroll;
  // Rows fully inside the window; a project's gap line is dropped when it would sit at the top.
  const visible = placed.filter((p) => p.top + (p.gapBefore ? 1 : 0) >= view && p.top + p.height <= view + listHeight);
  const inner = width - 2;
  const above = placed.some((p) => p.top + p.height <= view);
  const below = placed.some((p) => p.top + p.height > view + listHeight);

  return (
    <box
      width={width}
      flexShrink={0}
      flexDirection="column"
      backgroundColor={t.panel}
      paddingTop={1}
      paddingLeft={1}
      paddingRight={1}
      onMouseDown={() => ui.actions.setFocus("sidebar")}
      onMouseScroll={(e) => TOUCH && ui.actions.setCursor(moveCursor(rowsRef.current, ui.getState().cursor ?? cursor, e.scroll?.direction === "up" ? -1 : 1))}
    >
      <HostHeader width={inner} />
      <box height={1} flexShrink={0} />
      {!host ? (
        <>
          <text fg={t.muted}>{"No host configured"}</text>
          <box height={1} flexShrink={0} />
          <ActionList actions={addHost} onRun={runCommand} />
        </>
      ) : loading ? (
        <box flexDirection="column">
          <text wrapMode="none">
            <Shimmer text={host.connection.status === "connected" ? "Loading workspaces…" : "Waiting for daemon…"} />
          </text>
          <box height={1} />
          <Skeleton rows={Math.max(2, Math.min(8, Math.floor((height - 6) / 2)))} width={inner} widths={[0.45, 0.8, 0.6, 0.35, 0.75, 0.55]} indent={1} gap={1} />
        </box>
      ) : rows.length === 0 ? (
        <>
          <text fg={t.muted}>{"No projects yet"}</text>
          <box height={1} flexShrink={0} />
          <ActionList actions={addFolder} onRun={runCommand} />
        </>
      ) : (
        visible.map((p) => (
          <Row
            key={p.row.key}
            placed={p}
            showGap={p.gapBefore && p.top >= view}
            width={inner}
            isCursor={p.row.key === cursor}
            isSelected={p.row.kind === "workspace" && p.row.workspaceId === selected}
            focused={focused}
            onMouse={(e) => {
              e.stopPropagation(); // opening a row may move the focus on
              if (e.button === 2) return openMenu(p.row, e.x, e.y);
              ui.actions.setFocus("sidebar");
              if (e.button !== 0) return;
              activate(p.row, TOUCH);
              if (TOUCH && p.row.kind === "workspace" && width < COMPACT_COLS && ui.getState().sidebarVisible) ui.actions.toggleSidebar();
            }}
          />
        ))
      )}
      {above || below ? (
        <box position="absolute" right={1} bottom={hostRows}>
          <text fg={t.subtle}>{`${above ? "▲" : " "}${below ? "▼" : " "}`}</text>
        </box>
      ) : null}
      {others ? <HostList width={inner} height={hostRows} /> : null}
    </box>
  );
}

/** Every saved host, so switching is one click. */
function HostList({ width, height }: { width: number; height: number }) {
  const t = useTheme();
  const { runtimes, store } = useApp();
  const hosts = useSession((s) => s.hosts);
  const order = useSession((s) => s.hostOrder);
  const active = useSession((s) => s.activeHostId);
  return (
    <box position="absolute" left={1} bottom={1} width={width} height={height - 1} flexDirection="column" backgroundColor={t.panel}>
      <text fg={t.muted} attributes={TextAttributes.BOLD}>{" hosts"}</text>
      {order.slice(0, 6).map((id) => {
        const h = hosts[id];
        if (!h) return null;
        const waiting = Object.values(h.agents).filter((a) => !a.archivedAt && a.pendingPermissions?.length).length;
        const color = h.connection.status === "connected" ? t.success : h.connection.status === "connecting" ? t.warning : t.error;
        return (
          <box key={id} height={TOUCH ? 2 : 1} flexShrink={0} onMouseDown={() => {
            store.actions.setActiveHost(id);
            runtimes.setDefaultHost(id);
          }}>
            <text wrapMode="none">
              <span fg={color}>{" ● "}</span>
              <span fg={id === active ? t.text : t.muted}>{padEnd(truncate(h.config.label, width - 8), width - 8)}</span>
              <span fg={t.warning}>{waiting ? `▲${waiting}` : ""}</span>
            </text>
          </box>
        );
      })}
    </box>
  );
}

function HostHeader({ width }: { width: number }) {
  const t = useTheme();
  const host = useActiveHost();
  if (!host) return <text fg={t.muted}>{"—"}</text>;
  const c = host.connection;
  const dot = c.status === "connected" ? t.success : c.status === "connecting" ? t.warning : t.error;
  const version = host.serverVersion ? `v${host.serverVersion}` : c.status === "connected" ? "" : c.status;
  const skew = isVersionSkewed(host.serverVersion);
  const label = truncate(host.config.label, Math.max(4, width - version.length - 5));
  return (
    <text flexShrink={0} wrapMode="none">
      <span>{" "}</span>
      {c.status === "connected" ? <span fg={dot}>{"●"}</span> : <SpinnerSpan color={dot} />}
      <span>{" "}</span>
      <span fg={t.text} attributes={TextAttributes.BOLD}>{label}</span>
      <span fg={skew ? t.warning : t.subtle}>{`  ${version}${skew ? " ⚠" : ""}`}</span>
    </text>
  );
}

function Row(props: {
  placed: PlacedRow;
  showGap: boolean;
  width: number;
  isCursor: boolean;
  isSelected: boolean;
  focused: boolean;
  onMouse: (e: MouseEvent) => void;
}) {
  const t = useTheme();
  const { width, isCursor, isSelected, focused } = props;
  const row = props.placed.row;
  const gap = props.showGap ? <box height={1} flexShrink={0} /> : null;

  if (row.kind === "project") {
    const empty = row.workspaceCount === 0;
    const caret = empty && !row.hiddenCount ? " " : row.collapsed ? "▸" : "▾";
    const roll = row.collapsed ? workspaceStatusGlyph(row.status, t) : null;
    const count = row.collapsed && !empty ? `${row.workspaceCount}` : "";
    const suffix = row.hiddenCount ? `${count}${count ? " " : ""}+${row.hiddenCount}h` : count;
    const labelWidth = Math.max(4, width - 2 - suffix.length - (roll?.glyph.trim() ? 2 : 0) - 1);
    const bg = isCursor && focused ? t.element : undefined;
    return (
      <>
        {gap}
        <box height={TOUCH ? 2 : 1} flexShrink={0} backgroundColor={bg} onMouseDown={props.onMouse}>
          <text>
            <span fg={t.subtle}>{`${caret} `}</span>
            <span fg={empty ? t.subtle : t.muted} attributes={empty ? TextAttributes.NONE : TextAttributes.BOLD}>
              {padEnd(truncate(row.label, labelWidth), labelWidth)}
            </span>
            {roll?.glyph.trim() ? <span fg={roll.color}>{` ${roll.glyph}`}</span> : null}
            <span fg={t.subtle}>{` ${suffix}`}</span>
          </text>
        </box>
      </>
    );
  }

  // Workspace: status, name, and how many agents (or how many are waiting for you).
  const st = workspaceStatusGlyph(row.status, t);
  const glyph = st.glyph.trim() ? st : { glyph: "○", color: t.subtle };
  const bg = isCursor && focused ? t.element : isSelected ? t.raised : undefined;
  const waiting = row.agents.permissions;
  const count = waiting ? `▲${waiting}` : row.agents.total ? String(row.agents.total) : "";
  const textWidth = Math.max(4, width - 6 - count.length - (row.pinned ? 2 : 0));
  const meta = [row.branch, row.isWorktree ? "worktree" : null].filter(Boolean).join(" · ");
  return (
    <box flexDirection="column" height={TOUCH ? 3 : 1} flexShrink={0} backgroundColor={bg} onMouseDown={props.onMouse}>
      <text wrapMode="none">
        <span fg={t.accent}>{isSelected ? "▌" : " "}</span>
        <span>{"  "}</span>
        {row.status === "running" ? <SpinnerSpan color={glyph.color} /> : <span fg={glyph.color}>{glyph.glyph}</span>}
        <span>{" "}</span>
        {row.pinned ? <span fg={t.warning}>{"★ "}</span> : null}
        <span fg={row.hidden ? t.subtle : isSelected ? t.text : row.status === "done" ? t.subtle : t.muted} attributes={isSelected ? TextAttributes.BOLD : TextAttributes.NONE}>
          {padEnd(truncate(row.label, textWidth), textWidth)}
        </span>
        <span fg={waiting ? t.warning : t.subtle}>{count}</span>
      </text>
      {TOUCH ? (
        <text wrapMode="none">
          <span fg={t.accent}>{isSelected ? "▌" : " "}</span>
          <span fg={t.subtle}>{`    ${truncate(meta, Math.max(4, width - 6))}`}</span>
        </text>
      ) : null}
    </box>
  );
}
