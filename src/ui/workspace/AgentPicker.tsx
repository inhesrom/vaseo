// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import type { PaseoAgent } from "@getpaseo/client";
import type { HostState, HostTerminal } from "../../stores/session";
import { useTheme } from "../../theme/theme";
import { TOUCH } from "../../util/touch";
import { ActionList, type Action } from "../ActionList";
import { padEnd, truncate } from "../text";
import { relativeTime } from "../time";
import { tabId } from "./layout-model";

/** Tab ids the picker offers, in order: agents newest first, then terminals. */
export function pickerChoices(host: HostState | undefined, workspaceId: string): string[] {
  if (!host) return [];
  const agents = Object.values(host.agents).filter((a) => a.workspaceId === workspaceId && !a.archivedAt).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  return [...agents.map((a) => a.id), ...Object.values(host.terminals).filter((x) => x.workspaceId === workspaceId && !x.isScript).map((x) => tabId("terminal", x.id))];
}

/** The new tab page: things to start, then what can be opened in this split. The cursor is owned by the parent. */
export function AgentPicker(props: {
  agents: PaseoAgent[];
  terminals: HostTerminal[];
  cursor: number;
  width: number;
  height: number;
  onOpen: (tab: string) => void;
  actions?: Action[];
  /** The keys of the actions work now. */
  live?: boolean;
  onAction?: (id: string) => void;
}) {
  const t = useTheme();
  const { agents, terminals, width } = props;
  const row = TOUCH ? 2 : 1;
  const actions = props.actions ?? [];
  // Room for the list matters more than one action per line.
  const inline = props.height < actions.length * row + 6;
  const list = actions.length ? <ActionList actions={actions} inline={inline} live={props.live} onRun={(id) => props.onAction?.(id)} /> : null;
  if (agents.length + terminals.length === 0) {
    return (
      <box flexGrow={1} flexDirection="column">
        <text fg={t.subtle}>{"No agents in this workspace yet"}</text>
        <box height={1} flexShrink={0} />
        {list}
      </box>
    );
  }
  const items = [
    ...agents.map((a) => ({
      id: a.id,
      title: a.title || "Untitled agent",
      glyph: a.requiresAttention || a.status === "running" ? "●" : "○",
      color: a.requiresAttention ? t.warning : a.status === "running" ? t.info : t.subtle,
      meta: `${a.model ?? a.provider}  ${relativeTime(a.updatedAt)}`,
    })),
    ...terminals.map((x) => ({ id: tabId("terminal", x.id), title: x.title || x.name, glyph: "❯", color: t.term, meta: "terminal" })),
  ];
  const above = actions.length ? (inline ? 1 : actions.length) * row + 1 : 0;
  const rows = Math.max(1, Math.floor((props.height - 2 - above) / row));
  const offset = Math.max(0, Math.min(props.cursor - rows + 1, items.length - rows));
  return (
    <box flexDirection="column" flexGrow={1}>
      {list}
      {list ? <box height={1} flexShrink={0} /> : null}
      <text fg={t.subtle}>{"Open an agent or terminal"}</text>
      <box height={1} flexShrink={0} />
      {items.slice(offset, offset + rows).map((it, i) => {
        const sel = offset + i === props.cursor;
        const titleW = Math.max(8, width - it.meta.length - 6);
        return (
          <box key={it.id} height={row} flexShrink={0} backgroundColor={sel ? t.element : undefined} onMouseDown={() => props.onOpen(it.id)}>
            <text wrapMode="none">
              <span fg={t.accent}>{sel ? "▌" : " "}</span>
              <span fg={it.color}>{`${it.glyph} `}</span>
              <span fg={sel ? t.text : t.muted}>{padEnd(truncate(it.title, titleW), titleW)}</span>
              <span fg={t.subtle}>{`  ${it.meta}`}</span>
            </text>
          </box>
        );
      })}
    </box>
  );
}
