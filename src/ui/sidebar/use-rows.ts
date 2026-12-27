import { useMemo } from "react";
import { useSession, useSettings, useUi } from "../../stores/context";
import { buildSidebarRows, type SidebarRow } from "./model";

const OPEN = {};

/** The sidebar's rows for every host that has sent its list. `unfolded` ignores collapsed groups. */
export function useSidebarRows({ unfolded = false }: { unfolded?: boolean } = {}): { rows: SidebarRow[]; ready: boolean } {
  const hosts = useSession((s) => s.hosts);
  const order = useSession((s) => s.hostOrder);
  const groupBy = useSettings((s) => s.settings.groupBy);
  const collapsed = useUi((s) => (unfolded ? OPEN : s.collapsed));
  const hidden = useUi((s) => s.hiddenWorkspaces);
  const showHiddenWorkspaces = useUi((s) => s.showHiddenWorkspaces);
  return useMemo(() => {
    const loaded = order.flatMap((id) => {
      const h = hosts[id];
      return h && h.loaded.projects && h.loaded.workspaces ? [{ hostId: id, label: h.config.label, projects: h.projects, workspaces: h.workspaces, agents: h.agents }] : [];
    });
    return {
      rows: buildSidebarRows({ hosts: loaded, groupBy, showHost: order.length > 1, collapsed, hidden, showHiddenWorkspaces }),
      ready: loaded.length > 0,
    };
  }, [hosts, order, groupBy, collapsed, hidden, showHiddenWorkspaces]);
}
