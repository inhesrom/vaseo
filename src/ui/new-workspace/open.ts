import type { AppContextValue } from "../../stores/context";
import type { ProjectRef, SidebarHost } from "../sidebar/model";
import { choiceOf, emptyForm, projectChoices, type Form } from "./model";

type Ctx = Pick<AppContextValue, "ui" | "store">;

/** Hosts that have sent their projects, as the sidebar lists them. */
export function loadedHosts({ hosts, hostOrder }: ReturnType<AppContextValue["store"]["getState"]>): SidebarHost[] {
  return hostOrder.flatMap((id) => {
    const h = hosts[id];
    return h?.loaded.projects ? [{ hostId: id, label: h.config.label, projects: h.projects, workspaces: h.workspaces, agents: h.agents }] : [];
  });
}

/** The project a new workspace is most likely for: the row under the sidebar's cursor, else the workspace on screen. */
export function projectHere({ ui, store }: Ctx): ProjectRef | undefined {
  const u = ui.getState();
  const s = store.getState();
  const known = (hostId: string, projectId: string | null | undefined) => (projectId && s.hosts[hostId]?.projects[projectId] ? { hostId, projectId } : undefined);
  if (u.focus === "sidebar" && u.cursor) {
    for (const hostId of s.hostOrder) {
      if (!u.cursor.startsWith(`${hostId}:`)) continue;
      const rest = u.cursor.slice(hostId.length + 1);
      const found = known(hostId, rest.startsWith("ws:") ? s.hosts[hostId]?.workspaces[rest.slice(3)]?.projectId : rest);
      if (found) return found;
    }
  }
  const hostId = s.activeHostId;
  const workspaceId = hostId ? u.selectedWorkspace[hostId] : undefined;
  return hostId && workspaceId ? known(hostId, s.hosts[hostId]?.workspaces[workspaceId]?.projectId) : undefined;
}

/** Opens the form for a project, or the form that is still being worked on or has failed. */
export function openNewWorkspace(ctx: Ctx, project: ProjectRef | undefined = projectHere(ctx), form: Partial<Form> = {}) {
  const { ui, store } = ctx;
  const draft = ui.getState().newWorkspace;
  if (draft?.step || draft?.error) return ui.actions.openModal({ kind: "newWorkspace" });
  const choices = projectChoices(loadedHosts(store.getState()));
  const choice = project && choiceOf(choices, project);
  ui.actions.setNewWorkspace({
    form: { ...emptyForm(), source: choice ? { kind: "project", key: choice.key } : null, hostId: project?.hostId ?? store.getState().activeHostId, ...form },
    step: null, error: null, done: {},
  });
  ui.actions.openModal({ kind: "newWorkspace", ...(choice ? {} : { pick: choices.length ? ("project" as const) : ("folder" as const) }) });
}

/** Straight to typing a folder on the active host. Choosing it adds it, unless an agent is to start there too. */
export function openAddFolder({ ui, store }: Ctx, withAgent = false) {
  const draft = ui.getState().newWorkspace;
  if (draft?.step || draft?.error) return ui.actions.openModal({ kind: "newWorkspace" });
  ui.actions.setNewWorkspace({ form: { ...emptyForm(), hostId: store.getState().activeHostId, open: withAgent ? "agent" : "nothing" }, step: null, error: null, done: {} });
  ui.actions.openModal({ kind: "newWorkspace", pick: "folder", ...(withAgent ? {} : { quick: true }) });
}
