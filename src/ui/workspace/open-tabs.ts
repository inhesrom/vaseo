import type { PaseoAgent } from "@getpaseo/client";
import { getParentAddressFromLabels, getParentAgentIdFromLabels } from "@getpaseo/protocol/agent-labels";
import type { HostState } from "../../stores/session";
import { parseTab, tabId } from "./layout-model";

/** A subagent whose parent works in the same workspace is reached from the parent, not a tab. */
function isRoot(a: PaseoAgent, { agents, serverId }: Pick<HostState, "agents" | "serverId">): boolean {
  const parentId = getParentAgentIdFromLabels(a.labels);
  if (!parentId) return true;
  if (serverId && getParentAddressFromLabels(a.labels, serverId)?.serverId !== serverId) return true;
  const parent = agents[parentId];
  return !!parent && parent.workspaceId !== a.workspaceId;
}

type Host = Pick<HostState, "agents" | "terminals" | "loaded" | "serverId">;

/** What Paseo shows as tabs: live top-level agents, oldest first, then terminals. */
export function defaultTabs(host: Host, workspaceId: string): string[] {
  const agents = Object.values(host.agents)
    .filter((a) => a.workspaceId === workspaceId && !a.archivedAt && !a.background && isRoot(a, host))
    .sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0) || a.id.localeCompare(b.id));
  const terminals = Object.values(host.terminals).filter((x) => x.workspaceId === workspaceId && !x.isScript).map((x) => x.id).sort();
  return [...agents.map((a) => a.id), ...terminals.map((id) => tabId("terminal", id))];
}

/** Whether a tab's subject still exists. Until a list has loaded, its tabs get the benefit of the doubt. */
export function tabAlive(host: Host, workspaceId: string, id: string): boolean {
  const { kind, ref } = parseTab(id);
  if (kind === "terminal") return !host.loaded.terminals || !!host.terminals[ref];
  if (kind !== "agent") return true;
  const a = host.agents[ref];
  return !host.loaded.agents || (!!a && !a.archivedAt && a.workspaceId === workspaceId);
}
