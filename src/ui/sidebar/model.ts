// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
/**
 * Pure sidebar model: session state → flat list of rows (group headers and workspace rows).
 * Workspaces of every host share one list, grouped by project, by status, or not at all.
 */
import type { PaseoAgent, PaseoProject, PaseoWorkspace } from "@getpaseo/client";

export type WorkspaceStatus = PaseoWorkspace["status"];

export interface AgentStats {
  total: number;
  running: number;
  attention: number;
  permissions: number;
}

/** How the sidebar groups workspaces. */
export const GROUP_BY = ["project", "status", "none"] as const;
export type GroupBy = (typeof GROUP_BY)[number];

/** A project as one host knows it. */
export interface ProjectRef {
  hostId: string;
  projectId: string;
}

interface GroupRow {
  key: string;
  label: string;
  collapsed: boolean;
  workspaceCount: number;
  /** Hidden workspaces the group still has, shown as "+N hidden". */
  hiddenCount: number;
}

export interface ProjectRow extends GroupRow {
  kind: "project";
  /** The same repository can be a project on several hosts; the one used most recently is first. */
  projects: ProjectRef[];
  /** Rolled-up status so a collapsed project still signals activity. */
  status: WorkspaceStatus | null;
}

export interface StatusRow extends GroupRow {
  kind: "status";
  status: WorkspaceStatus;
}

export interface WorkspaceRow {
  kind: "workspace";
  key: string;
  hostId: string;
  workspaceId: string;
  /** Header the row is under; null in an ungrouped list. */
  groupKey: string | null;
  label: string;
  /** Second line: what the grouping does not already say (host, project). */
  detail: string | null;
  branch: string | null;
  status: WorkspaceStatus;
  pinned: boolean;
  /** Hidden, but listed because "show hidden" is on: drawn dim. */
  hidden: boolean;
  isWorktree: boolean;
  diff: { additions: number; deletions: number } | null;
  agents: AgentStats;
}

export type SidebarRow = ProjectRow | StatusRow | WorkspaceRow;

export interface SidebarHost {
  hostId: string;
  label: string;
  projects: Record<string, PaseoProject>;
  workspaces: Record<string, PaseoWorkspace>;
  agents: Record<string, PaseoAgent>;
}

export interface SidebarInput {
  hosts: SidebarHost[];
  groupBy?: GroupBy;
  /** Say which host each workspace is on. */
  showHost?: boolean;
  collapsed: Record<string, true>;
  /** Hidden workspace keys (`${hostId}:${workspaceId}`). */
  hidden?: Record<string, true>;
  showHiddenWorkspaces?: boolean;
}

/** Most urgent first; used to roll workspace status up to the project. */
const STATUS_PRIORITY: WorkspaceStatus[] = ["needs_input", "attention", "failed", "running", "waiting", "done"];

/** Status groups from top to bottom, named as in Paseo's own app. */
export const STATUS_GROUPS: { status: WorkspaceStatus; label: string }[] = [
  { status: "needs_input", label: "Needs input" },
  { status: "failed", label: "Failed" },
  { status: "attention", label: "Ready to review" },
  { status: "running", label: "Working" },
  { status: "waiting", label: "Waiting" },
  { status: "done", label: "Done" },
];

/** Paseo 0.22 allows workspaces without a project; they share one group that is not a real project. */
export const NO_PROJECT = "~none";

export const projectKey = (hostId: string, projectId: string) => `${hostId}:${projectId}`;
export const statusKey = (status: WorkspaceStatus) => `~status:${status}`;
export const workspaceKey = (hostId: string, workspaceId: string) => `${hostId}:ws:${workspaceId}`;

export function agentStatsByWorkspace(agents: Record<string, PaseoAgent>): Map<string, AgentStats> {
  const out = new Map<string, AgentStats>();
  for (const a of Object.values(agents)) {
    if (!a.workspaceId || a.archivedAt) continue;
    const s = out.get(a.workspaceId) ?? { total: 0, running: 0, attention: 0, permissions: 0 };
    s.total++;
    if (a.status === "running") s.running++;
    if (a.requiresAttention) s.attention++;
    s.permissions += a.pendingPermissions?.length ?? 0;
    out.set(a.workspaceId, s);
  }
  return out;
}

const recency = (w: PaseoWorkspace) => Date.parse(w.activityAt ?? w.statusEnteredAt ?? w.createdAt ?? "") || 0;

export function compareWorkspaces(a: PaseoWorkspace, b: PaseoWorkspace): number {
  const pa = a.pinnedAt ? 1 : 0;
  const pb = b.pinnedAt ? 1 : 0;
  if (pa !== pb) return pb - pa;
  return recency(b) - recency(a);
}

/** Finished or failed, and nobody has looked yet. Once read, both count as done. */
export const isUnread = (w: Pick<PaseoWorkspace, "status"> | undefined): boolean => w?.status === "attention" || w?.status === "failed";

export function workspaceLabel(w: PaseoWorkspace): string {
  return (w.title || w.name || w.id).trim();
}

export function workspaceBranch(w: PaseoWorkspace): string | null {
  const checkout = (w as { project?: { checkout?: { currentBranch?: string | null } } }).project?.checkout;
  return checkout?.currentBranch ?? null;
}

/** Keys that fold a header. A project shared by hosts folds on all of them, whichever is connected. */
export const foldKeys = (row: ProjectRow | StatusRow): string[] =>
  row.kind === "project" ? row.projects.map((p) => projectKey(p.hostId, p.projectId)) : [row.key];

interface Item {
  host: SidebarHost;
  w: PaseoWorkspace;
}

export interface ProjectGroup {
  /** The same on every device: the repository, or the host's own project. */
  id: string;
  projects: ProjectRef[];
  label: string;
  renamed: boolean;
  items: Item[];
}

/** One group per project; hosts with a checkout of the same repository share it. */
export function projectGroups(hosts: SidebarHost[]): ProjectGroup[] {
  const groups = new Map<string, ProjectGroup>();
  for (const host of hosts) {
    const known = Object.values(host.projects);
    const uses = new Map<string, number>();
    for (const p of known) if (p.projectKey) uses.set(p.projectKey, (uses.get(p.projectKey) ?? 0) + 1);
    const mine = new Map<string, ProjectGroup>();
    const add = (projectId: string, id: string, label: string, renamed: boolean) => {
      const group = groups.get(id) ?? { id, projects: [], label, renamed, items: [] };
      if (renamed && !group.renamed) Object.assign(group, { label, renamed });
      group.projects.push({ hostId: host.hostId, projectId });
      groups.set(id, group);
      mine.set(projectId, group);
      return group;
    };
    for (const p of known) {
      // Two projects of one repository on one host were kept apart on purpose.
      const shared = p.projectKey && uses.get(p.projectKey) === 1;
      add(p.projectId, shared ? `=${p.projectKey}` : projectKey(host.hostId, p.projectId), p.projectCustomName || p.projectDisplayName || p.projectId, !!p.projectCustomName);
    }
    for (const w of Object.values(host.workspaces)) {
      if (w.archivingAt) continue;
      const projectId = w.projectId ?? NO_PROJECT;
      // Projects known only through a workspace still get a header.
      const group = mine.get(projectId)
        ?? add(projectId, projectId === NO_PROJECT ? NO_PROJECT : projectKey(host.hostId, projectId), w.projectDisplayName || (projectId === NO_PROJECT ? "No project" : projectId), false);
      group.items.push({ host, w });
    }
  }
  return [...groups.values()];
}

const enteredStatus = (w: PaseoWorkspace) => Date.parse(w.statusEnteredAt ?? "") || recency(w);
const compareInStatus = (a: PaseoWorkspace, b: PaseoWorkspace) => Number(!!b.pinnedAt) - Number(!!a.pinnedAt) || enteredStatus(b) - enteredStatus(a);

export function buildSidebarRows(input: SidebarInput): SidebarRow[] {
  const { hosts, groupBy = "project", showHost = false, collapsed, hidden = {}, showHiddenWorkspaces = false } = input;
  const stats = new Map(hosts.map((h) => [h.hostId, agentStatsByWorkspace(h.agents)]));
  const isHidden = ({ host, w }: Item) => !!hidden[`${host.hostId}:${w.id}`];
  /** A hidden workspace still belongs to its group: it is counted, but only listed when asked. */
  const listed = (items: Item[]) => (showHiddenWorkspaces ? [...items] : items.filter((x) => !isHidden(x)));
  const counts = (items: Item[]) => {
    const hiddenCount = items.filter(isHidden).length;
    return { workspaceCount: items.length - hiddenCount, hiddenCount };
  };
  const row = (item: Item, groupKey: string | null, project: string | null): WorkspaceRow => {
    const { host, w } = item;
    return {
      kind: "workspace",
      key: workspaceKey(host.hostId, w.id),
      hostId: host.hostId,
      workspaceId: w.id,
      groupKey,
      label: workspaceLabel(w),
      detail: [showHost ? host.label : null, project].filter(Boolean).join(" · ") || null,
      branch: workspaceBranch(w),
      status: w.status,
      pinned: !!w.pinnedAt,
      hidden: isHidden(item),
      isWorktree: w.workspaceKind === "worktree",
      diff: w.diffStat ?? null,
      agents: stats.get(host.hostId)?.get(w.id) ?? { total: 0, running: 0, attention: 0, permissions: 0 },
    };
  };
  const projects = projectGroups(hosts);

  if (groupBy !== "project") {
    const names = new Map<Item, string | null>();
    for (const g of projects) for (const x of g.items) names.set(x, x.w.projectId ? g.label : null);
    const all = [...names.keys()];
    if (groupBy === "none") return listed(all).sort((a, b) => compareWorkspaces(a.w, b.w)).map((x) => row(x, null, names.get(x)!));
    // A status from a newer daemon must not make its workspaces disappear.
    const groupOf = ({ w }: Item) => (STATUS_GROUPS.some((g) => g.status === w.status) ? w.status : "done");
    return STATUS_GROUPS.flatMap(({ status, label }): SidebarRow[] => {
      const items = all.filter((x) => groupOf(x) === status);
      const list = listed(items).sort((a, b) => compareInStatus(a.w, b.w));
      if (!list.length) return [];
      const key = statusKey(status);
      const header: StatusRow = { kind: "status", key, status, label, collapsed: !!collapsed[key], ...counts(items) };
      return [header, ...(header.collapsed ? [] : list.map((x) => row(x, key, names.get(x)!)))];
    });
  }

  const groups = projects.map((g) => {
    const list = listed(g.items).sort((a, b) => compareWorkspaces(a.w, b.w));
    const latestOn = (hostId: string) => Math.max(0, ...g.items.filter((x) => x.host.hostId === hostId).map((x) => recency(x.w)));
    return {
      ...g,
      // Before sorting: the key must not change with what was used last.
      key: projectKey(g.projects[0]!.hostId, g.projects[0]!.projectId),
      projects: [...g.projects].sort((a, b) => latestOn(b.hostId) - latestOn(a.hostId)),
      list,
      latest: Math.max(0, ...list.map((x) => recency(x.w))),
    };
  });
  // Active projects first (by latest workspace activity), then empty ones alphabetically.
  groups.sort((a, b) => b.latest - a.latest || a.label.localeCompare(b.label));

  return groups.flatMap((g): SidebarRow[] => {
    const statuses = new Set(g.list.map((x) => x.w.status));
    const header: ProjectRow = {
      kind: "project",
      key: g.key,
      projects: g.projects,
      label: g.label,
      collapsed: g.projects.some((p) => collapsed[projectKey(p.hostId, p.projectId)]),
      ...counts(g.items),
      status: STATUS_PRIORITY.find((s) => statuses.has(s)) ?? null,
    };
    return [header, ...(header.collapsed ? [] : g.list.map((x) => row(x, g.key, null)))];
  });
}

/** Keeps the cursor on a valid row after the list changes (collapse moves it explicitly). */
export function resolveCursor(rows: SidebarRow[], cursor: string | null): string | null {
  if (rows.length === 0) return null;
  if (cursor && rows.some((r) => r.key === cursor)) return cursor;
  return rows.find((r) => r.kind === "workspace")?.key ?? rows[0]!.key;
}

export function moveCursor(rows: SidebarRow[], cursor: string | null, delta: number): string | null {
  if (rows.length === 0) return null;
  const i = Math.max(0, rows.findIndex((r) => r.key === cursor));
  return rows[Math.min(rows.length - 1, Math.max(0, i + delta))]!.key;
}
