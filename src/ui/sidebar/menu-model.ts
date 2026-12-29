// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
/** What the sidebar's context menu offers for a row, as pure data. */
import type { PaseoAgent, PaseoProject, PaseoWorkspace } from "@getpaseo/client";
import type { AgentTarget, SidebarMenuTarget } from "../../stores/ui";
import { compareWorkspaces, isUnread, projectKey, workspaceLabel, type ProjectRef } from "./model";

export type MenuAction =
  | "open"
  | "newAgent"
  | "newWorkspace"
  | "copyPath"
  | "openIn"
  | "rename"
  | "favourite"
  | "hide"
  | "unhide"
  | "showHidden"
  | "read"
  | "unread"
  | "archive"
  | "toggle"
  | "removeProject";

export interface MenuItem {
  id: MenuAction;
  label: string;
  /** Dim text on the right. */
  hint?: string;
  /** Runs it, in the menu and on its row in the sidebar; shown as the hint. */
  key?: string;
  /** Which host's project it acts on, when the row stands for several. */
  on?: ProjectRef;
  danger?: boolean;
  disabled?: boolean;
}

export interface MenuHost {
  projects: Record<string, PaseoProject>;
  workspaces: Record<string, PaseoWorkspace>;
  agents: Record<string, PaseoAgent>;
  collapsed: Record<string, true>;
  /** Hidden workspace keys and whether they are listed, for the project menu's "Show N hidden". */
  hidden?: Record<string, true>;
  showHidden?: boolean;
  /** The host's name, and the same project on other hosts. */
  label?: string;
  also?: (ProjectRef & { label: string; workspaces: Record<string, PaseoWorkspace> })[];
}

export const workspaceDirectory = (w: PaseoWorkspace) => w.workspaceDirectory ?? w.projectRootPath ?? null;

/** The workspace a project's "new agent" goes to: its most recent one. */
export function projectWorkspace(host: Pick<MenuHost, "workspaces">, projectId: string): PaseoWorkspace | undefined {
  return Object.values(host.workspaces)
    .filter((w) => w.projectId === projectId && !w.archivingAt)
    .sort(compareWorkspaces)[0];
}

/** The workspace a menu acts on (a project acts through its most recent workspace). */
export function menuWorkspace(host: Pick<MenuHost, "workspaces">, target: SidebarMenuTarget): PaseoWorkspace | undefined {
  return target.kind === "workspace" ? host.workspaces[target.workspaceId] : projectWorkspace(host, target.projectId);
}

export function menuTitle(host: Pick<MenuHost, "projects" | "workspaces">, target: SidebarMenuTarget): string {
  if (target.kind === "workspace") {
    const w = host.workspaces[target.workspaceId];
    return w ? workspaceLabel(w) : "Workspace";
  }
  return host.projects[target.projectId]?.projectDisplayName ?? "Project";
}

export function menuItems(host: MenuHost, hostId: string, target: SidebarMenuTarget): MenuItem[] {
  const w = menuWorkspace(host, target);
  const hidden = target.kind === "workspace" && !!host.hidden?.[`${hostId}:${target.workspaceId}`];
  if (target.kind === "project") {
    const everywhere = [{ hostId, projectId: target.projectId, label: host.label ?? hostId, workspaces: host.workspaces }, ...(host.also ?? [])];
    const collapsed = everywhere.some((p) => host.collapsed[projectKey(p.hostId, p.projectId)]);
    const hiddenHere = everywhere.flatMap((p) =>
      Object.values(p.workspaces).filter((x) => x.projectId === p.projectId && !x.archivingAt && !!host.hidden?.[`${p.hostId}:${x.id}`]),
    ).length;
    return [
      { id: "newWorkspace", label: "New workspace…", key: "N" },
      { id: "newAgent", label: "New agent", hint: everywhere.length > 1 ? host.label : undefined, disabled: !w },
      ...(hiddenHere ? [{ id: "showHidden" as const, label: host.showHidden ? "Hide hidden workspaces" : `Show ${hiddenHere} hidden`, key: "U" }] : []),
      { id: "toggle", label: collapsed ? "Expand" : "Collapse", hint: "h l" },
      ...everywhere.map(({ hostId, projectId, label }) => ({
        id: "removeProject" as const,
        label: everywhere.length > 1 ? `Remove from ${label}…` : "Remove project…",
        on: { hostId, projectId },
        danger: true,
      })),
    ];
  }
  return [
    { id: "open", label: "Open", hint: "⏎" },
    { id: "newAgent", label: "New agent", disabled: !w },
    { id: "newWorkspace", label: "New workspace…", key: "N", disabled: !w?.projectId },
    { id: "favourite", label: w?.pinnedAt ? "Unfavourite" : "Favourite", key: "f" },
    isUnread(w) ? { id: "read", label: "Mark as read", key: "r" } : { id: "unread", label: "Mark as unread", key: "R", disabled: !w },
    { id: "openIn", label: "Open in…", key: "O", disabled: !w },
    { id: "rename", label: "Rename…", key: "c", disabled: !w },
    { id: "copyPath", label: "Copy path", disabled: !w || !workspaceDirectory(w) },
    hidden
      ? { id: "unhide" as const, label: "Unhide", key: "u" }
      : { id: "hide" as const, label: "Hide on this device", key: "x" },
    { id: "archive", label: "Archive…", key: "a", danger: true },
  ];
}

/** Where "new agent" runs for this menu, or null when the workspace is gone. */
export function menuAgentTarget(host: Pick<MenuHost, "workspaces">, hostId: string, target: SidebarMenuTarget): AgentTarget | null {
  const w = menuWorkspace(host, target);
  if (!w) return null;
  const cwd = workspaceDirectory(w);
  const label = (cwd ?? w.id).split("/").filter(Boolean).pop() ?? w.id;
  return { hostId, workspaceId: w.id, cwd: cwd ?? "", label };
}
