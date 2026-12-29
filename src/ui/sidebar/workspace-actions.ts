// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
/** Sidebar actions that touch the daemon or the local list, shared by the keys and the context menu. */
import type { RuntimeManager } from "../../paseo/runtime-manager";
import type { SessionStore } from "../../stores/session";
import type { UiStore } from "../../stores/ui";
import { buildSidebarRows, isUnread } from "./model";

export interface WorkspaceCtx {
  ui: UiStore;
  store: SessionStore;
  runtimes: RuntimeManager;
  hostId: string;
}

/** Puts a workspace on screen, making its host the active one. */
export function showWorkspace({ ui, store, runtimes }: Omit<WorkspaceCtx, "hostId">, hostId: string, workspaceId: string): void {
  // Selected first, so the host does not flash the workspace it had open before.
  ui.actions.selectWorkspace(hostId, workspaceId);
  if (store.getState().activeHostId === hostId) return;
  store.actions.setActiveHost(hostId);
  runtimes.setDefaultHost(hostId);
}

/**
 * Favourite/unfavourite = the daemon's pin, so it is the star Paseo Desktop shows. The row
 * updates at once and is put back if the daemon refuses.
 */
export function setFavourite(ctx: WorkspaceCtx, workspaceId: string): void {
  const { ui, store, runtimes, hostId } = ctx;
  const ws = store.getState().hosts[hostId]?.workspaces[workspaceId];
  if (!ws) return;
  const next = !ws.pinnedAt;
  store.actions.upsertWorkspace(hostId, { ...ws, pinnedAt: next ? new Date().toISOString() : null });
  void runtimes.get(hostId)?.setPinned(workspaceId, next).then(
    () => ui.actions.toast(next ? "Favourited" : "Unfavourited", "success"),
    (err: unknown) => {
      store.actions.upsertWorkspace(hostId, ws);
      ui.actions.toast(err instanceof Error ? err.message : String(err), "error", 5000);
    },
  );
}

/**
 * Marks a workspace read or unread for every Paseo client. The daemon decides which agent carries
 * the mark and sends the new status, so nothing changes here until it answers.
 */
export async function setRead({ ui, store, runtimes, hostId }: WorkspaceCtx, workspaceId: string, read: boolean): Promise<void> {
  const runtime = runtimes.get(hostId);
  const ws = store.getState().hosts[hostId]?.workspaces[workspaceId];
  if (!runtime || !ws) return;
  if (isUnread(ws) === !read) return ui.actions.toast(read ? "Already read" : "Already unread");
  try {
    await runtime.setRead(workspaceId, read);
    ui.actions.toast(read ? "Marked as read" : "Marked as unread", "success");
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    ui.actions.toast(/no read agent/i.test(why) ? "Nothing to mark: no agent here has finished" : why, "error", 5000);
  }
}

/** Puts a hidden workspace back in the sidebar. */
export function unhideWorkspace({ ui, hostId }: WorkspaceCtx, workspaceId: string): void {
  const key = `${hostId}:${workspaceId}`;
  const { hiddenWorkspaces } = ui.getState();
  if (hiddenWorkspaces[key]) {
    ui.actions.showWorkspace(key);
    return ui.actions.toast("Back in the sidebar", "success");
  }
  ui.actions.toast(Object.keys(hiddenWorkspaces).length ? "This one is not hidden · U shows the hidden ones" : "Nothing is hidden");
}

/** Hides a workspace; if it is on screen, the next visible one on its host takes its place. */
export function hideWorkspace(ctx: WorkspaceCtx, workspaceId: string): void {
  const { ui, store, hostId } = ctx;
  const host = store.getState().hosts[hostId];
  if (!host) return;
  const rows = buildSidebarRows({
    hosts: [{ hostId, label: host.config.label, projects: host.projects, workspaces: host.workspaces, agents: host.agents }],
    collapsed: ui.getState().collapsed,
    hidden: ui.getState().hiddenWorkspaces,
  });
  const next = rows.find((r) => r.kind === "workspace" && r.workspaceId !== workspaceId);
  ui.actions.hideWorkspace(hostId, workspaceId, next?.kind === "workspace" ? next.workspaceId : undefined);
  ui.actions.toast("Hidden · U in the sidebar shows hidden workspaces", "info", 5000);
}
