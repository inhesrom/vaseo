/**
 * Creates a workspace step by step. What is finished is remembered, so trying again after a failure
 * does not clone twice or leave a second worktree behind, unless what it was made from has changed.
 */
import type { HostRuntime } from "../../paseo/host-runtime";
import type { AppContextValue } from "../../stores/context";
import { tabsKey } from "../../stores/ui";
import { showWorkspace } from "../sidebar/workspace-actions";
import { tabId } from "../workspace/layout-model";
import { repoLabel, type Form, type Plan } from "./model";

export interface Done {
  clone?: { of: string; projectId: string; path: string };
  workspace?: { of: string; id: string };
}

/** The form that is open, or whose work goes on behind it. */
export interface Draft {
  form: Form;
  /** The step being done; null while the form is being filled in. */
  step: string | null;
  error: string | null;
  done: Done;
}

type Runtime = Pick<HostRuntime, "cloneRepository" | "openFolder" | "createWorkspace" | "createAgent" | "createTerminal">;

export async function create(plan: Plan, runtime: Runtime, before: Done, report: (step: string, done: Done) => void, shell?: string): Promise<{ workspaceId: string; tab: string | null; done: Done }> {
  let done = before;
  let { place } = plan;
  if (plan.clone) {
    const of = JSON.stringify([plan.hostId, plan.clone]);
    if (done.clone?.of !== of) {
      report(`Cloning ${repoLabel(plan.clone.repo)}…`, done);
      done = { clone: { of, ...(await runtime.cloneRepository(plan.clone.repo, plan.clone.into)) } };
    }
    place = done.clone;
  }
  // By where the project is, not how it got there: once cloned, the host simply has it.
  const of = JSON.stringify([plan.hostId, plan.folder, place?.path, plan.workIn, plan.existing, plan.start, plan.itself, plan.name]);
  if (done.workspace?.of !== of) {
    report(plan.workIn === "worktree" ? "Making the worktree and running its setup…" : "Opening the folder…", done);
    const id = plan.folder
      ? (await runtime.openFolder(plan.folder.path, plan.folder.create)).id
      : await runtime.createWorkspace({ ...plan, place: place! });
    done = { ...done, workspace: { of, id } };
  }
  const workspaceId = done.workspace!.id;
  let tab: string | null = null;
  if (plan.open === "agent") {
    report("Starting the agent…", done);
    const { provider, modeId, thinkingOptionId } = plan.agent!;
    tab = (await runtime.createAgent({
      workspaceId,
      config: { provider, ...(modeId ? { modeId } : {}), ...(thinkingOptionId ? { thinkingOptionId } : {}) },
      ...(plan.message ? { prompt: plan.message } : {}),
    })).id;
  } else if (plan.open === "terminal") {
    report("Opening a terminal…", done);
    tab = tabId("terminal", await runtime.createTerminal(workspaceId, shell));
  }
  return { workspaceId, tab, done };
}

type Ctx = Pick<AppContextValue, "ui" | "store" | "runtimes" | "settings">;

/** Runs a plan for the open form. The dialog can be closed meanwhile; then a message says how it ended. `narrow`: only one pane shows at a time. */
export async function submit(ctx: Ctx, plan: Plan, narrow = false): Promise<void> {
  const { ui, runtimes, settings } = ctx;
  const update = (change: Partial<Draft>) => ui.actions.updateNewWorkspace(change);
  const open = () => ui.getState().modal?.kind === "newWorkspace";
  const runtime = runtimes.get(plan.hostId);
  if (!runtime) return update({ error: "This host is not connected" });
  update({ step: "Starting…", error: null });
  try {
    const made = await create(plan, runtime, ui.getState().newWorkspace?.done ?? {}, (step, done) => update({ step, done }), settings.getState().settings.terminalShell);
    const key = tabsKey(plan.hostId, made.workspaceId);
    if (made.tab) ui.actions.showTab(key, made.tab);
    const visible = open();
    ui.actions.setNewWorkspace(null);
    if (!visible) return ui.actions.toast(`${plan.label}: the new workspace is ready`, "success", 8000);
    ui.actions.closeModal();
    showWorkspace(ctx, plan.hostId, made.workspaceId);
    ui.actions.setCursor(`${plan.hostId}:ws:${made.workspaceId}`);
    if (narrow && ui.getState().sidebarVisible) ui.actions.toggleSidebar();
    // Nothing was said to the agent yet: the next thing is to say it.
    ui.actions.setFocus(plan.open === "agent" && !plan.message ? "composer" : plan.open === "terminal" ? "terminal" : "main");
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    const step = ui.getState().newWorkspace?.step?.replace(/…$/, "") ?? "";
    update({ step: null, error: `${step}: ${error}` });
    if (!open()) ui.actions.toast(`New workspace failed. ${step}: ${error} · N opens the form again`, "error", 15000);
  }
}
