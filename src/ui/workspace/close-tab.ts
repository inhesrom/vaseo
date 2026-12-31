/**
 * Closing a tab. As in Paseo, closing an agent's tab archives the agent, and asks first while it is
 * working. A subagent, a terminal or a file only leaves the screen.
 */
import { getParentAgentIdFromLabels } from "@getpaseo/protocol/agent-labels";
import type { AppContextValue } from "../../stores/context";
import { layoutOf, tabsKey } from "../../stores/ui";
import { canStop } from "../status";
import * as L from "./layout-model";
import { replaceTab } from "./tabs-model";

type App = Pick<AppContextValue, "ui" | "store" | "runtimes">;

export function closeTab(app: App, hostId: string, workspaceId: string, id?: string, leafId?: string) {
  const { ui, store } = app;
  const key = tabsKey(hostId, workspaceId);
  const layout = layoutOf(ui.getState(), key);
  const asked = (leafId && L.findLeaf(layout, leafId)) || L.focusedLeaf(layout);
  const target = id ?? asked.tabs.active;
  // A narrow screen has one strip for all splits, so the tab can be in another one.
  const leaf = [asked, ...L.leaves(layout.root)].find((x) => target && x.tabs.tabs.includes(target));
  if (!target || !leaf) return;
  const { kind, ref } = L.parseTab(target);
  const agent = kind === "agent" ? store.getState().hosts[hostId]?.agents[ref] : undefined;
  const elsewhere = L.leaves(layout.root).some((x) => x.id !== leaf.id && x.tabs.tabs.includes(target));
  if (!agent || agent.archivedAt || elsewhere || getParentAgentIdFromLabels(agent.labels)) return ui.actions.closeTab(key, target, leaf.id);
  if (!canStop(agent)) return void archiveAgent(app, hostId, agent.id);
  ui.actions.openModal({
    kind: "confirm",
    title: "Archive running agent?",
    body: `"${agent.title || "Untitled agent"}" is still working. Closing its tab stops it and archives it with its subagents.`,
    confirmLabel: "Archive",
    action: "agent.archive",
    payload: { hostId, agentId: agent.id },
  });
}

/** Archives an agent. Its tab goes at once, and comes back if the host refuses. */
export async function archiveAgent({ ui, store, runtimes }: App, hostId: string, agentId: string) {
  const find = () => store.getState().hosts[hostId]?.agents[agentId];
  const workspaceId = find()?.workspaceId;
  const key = workspaceId ? tabsKey(hostId, workspaceId) : null;
  if (key) for (const leaf of L.leaves(layoutOf(ui.getState(), key).root)) ui.actions.closeTab(key, agentId, leaf.id);
  try {
    const { archivedAt } = await runtimes.get(hostId)!.archive(agentId);
    const agent = find();
    // Before the host's own update arrives, so that the tab does not show up again in between.
    if (agent && !agent.archivedAt) store.actions.upsertAgent(hostId, { ...agent, archivedAt });
    ui.actions.toast("Agent archived", "success");
  } catch (err) {
    ui.actions.toast(`Not archived: ${err instanceof Error ? err.message : String(err)}`, "error", 6000);
  } finally {
    if (key) ui.actions.forgetClosed(key, agentId);
  }
}

/**
 * /clear for an agent that has no such command itself. As in Paseo, a new agent with the same setup takes
 * its place and the old one is archived. Asks first while it is working.
 */
export function clearAgent(app: App, hostId: string, agentId: string): void | Promise<void> {
  const agent = app.store.getState().hosts[hostId]?.agents[agentId];
  if (!agent) return;
  if (!canStop(agent)) return startFresh(app, hostId, agentId);
  app.ui.actions.openModal({
    kind: "confirm",
    title: "Clear a running agent?",
    body: `"${agent.title || "Untitled agent"}" is still working. Clearing stops it, archives it with its subagents, and starts a new agent in its place.`,
    confirmLabel: "Clear",
    action: "agent.clear",
    payload: { hostId, agentId },
  });
}

/** The old agent goes only once there is a new one, so a refusal loses nothing. */
export async function startFresh(app: App, hostId: string, agentId: string) {
  const { ui, store, runtimes } = app;
  const workspaceId = store.getState().hosts[hostId]?.agents[agentId]?.workspaceId;
  const fresh = await runtimes.get(hostId)!.startFresh(agentId);
  if (workspaceId) {
    const key = tabsKey(hostId, workspaceId);
    // Its place in the bar, and every split it is in. The daemon's list may have added the new one already.
    ui.actions.updateLayout((l) => {
      let next = L.closeEverywhere(l, fresh);
      for (const leaf of L.leaves(next.root)) if (leaf.tabs.tabs.includes(agentId)) next = L.updateLeaf(next, leaf.id, (t) => replaceTab(t, agentId, fresh));
      return next;
    }, key);
    ui.actions.showTab(key, fresh);
  }
  await archiveAgent(app, hostId, agentId);
}
