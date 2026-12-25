import { useMemo } from "react";
import { useActiveHost, useApp, useUi } from "../../stores/context";
import { useTheme } from "../../theme/theme";
import { TOUCH } from "../../util/touch";
import { SpinnerSpan } from "../motion/Motion";
import { workspaceStatusGlyph } from "../status";
import { buildSidebarRows, type SidebarRow } from "./model";

export const RAIL_COLS = 5;
const ROW = TOUCH ? 2 : 1;
const TOP = 3;

/** The collapsed sidebar: an arrow to open it again, and one status mark per workspace. */
export function Rail({ height }: { height: number }) {
  const t = useTheme();
  const { ui } = useApp();
  const host = useActiveHost();
  const hidden = useUi((s) => s.hiddenWorkspaces);
  const selected = useUi((s) => (host ? s.selectedWorkspace[host.config.id] : undefined));
  const rows = useMemo(
    () =>
      host
        ? buildSidebarRows({ hostId: host.config.id, projects: host.projects, workspaces: host.workspaces, agents: host.agents, collapsed: {}, hidden })
            .filter((r): r is Extract<SidebarRow, { kind: "workspace" }> => r.kind === "workspace")
        : [],
    [host?.config.id, host?.projects, host?.workspaces, host?.agents, hidden],
  );
  const fit = Math.max(1, Math.floor((height - TOP) / ROW));
  const at = rows.findIndex((r) => r.workspaceId === selected);
  const first = Math.max(0, Math.min(rows.length - fit, at - fit + 1));

  return (
    <box id="sidebar-rail" width={RAIL_COLS} height={height} flexShrink={0} flexDirection="column" backgroundColor={t.panel}>
      <box id="sidebar-open" height={TOP} flexShrink={0} alignItems="center" justifyContent="center" onMouseDown={() => ui.actions.toggleSidebar()}>
        <text fg={t.accent}>{"›"}</text>
      </box>
      {rows.slice(first, first + fit).map((r) => {
        const on = r.workspaceId === selected;
        const g = workspaceStatusGlyph(r.status, t);
        return (
          <box key={r.key} height={ROW} flexShrink={0} backgroundColor={on ? t.element : undefined}
            onMouseDown={(e) => {
              if (e.button !== 0 || !host) return;
              ui.actions.selectWorkspace(host.config.id, r.workspaceId);
              ui.actions.setCursor(r.key);
              ui.actions.setFocus("main");
            }}>
            <text wrapMode="none">
              <span fg={t.accent}>{on ? "▌ " : "  "}</span>
              {r.status === "running" ? <SpinnerSpan color={g.color} /> : <span fg={g.color}>{g.glyph.trim() ? g.glyph : "○"}</span>}
            </text>
          </box>
        );
      })}
    </box>
  );
}
