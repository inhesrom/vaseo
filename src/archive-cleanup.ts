/**
 * Deletes agents that have been archived for longer than Settings, Agents says. Deleting cannot be
 * undone and an archive can go back months, so nothing is deleted on a host until you have agreed
 * to it there once (the agent.cleanArchive command). After that it happens by itself.
 */
import type { PaseoAgent } from "@getpaseo/client";
import { activeCommands } from "./keyboard/dispatch";
import { commandKey } from "./keyboard/hints";
import { log } from "./log";
import type { AppContextValue } from "./stores/context";
import { TOUCH } from "./util/touch";

const DAY = 86_400_000;
/** Long enough after connecting, or after a change of the setting, for synced settings to arrive and for you to finish choosing. */
const SETTLE_MS = 60_000;
const EVERY_MS = 3_600_000;

type App = Pick<AppContextValue, "ui" | "store" | "runtimes" | "settings">;

export const daysText = (days: number) => `${days} day${days === 1 ? "" : "s"}`;

/** Archived at least `days` days ago. Never one that is not archived, or whose date cannot be read. */
export function expiredAgents<A extends Pick<PaseoAgent, "archivedAt">>(agents: A[], days: number, now: number): A[] {
  if (!(days > 0)) return [];
  return agents.filter((a) => a.archivedAt && now - Date.parse(a.archivedAt) >= days * DAY);
}

async function readExpired({ runtimes, settings }: App, hostId: string) {
  const runtime = runtimes.get(hostId);
  if (!runtime) throw new Error("Host unavailable");
  const { agents, serverId } = await runtime.listAgentsForDeletion();
  const days = settings.getState().settings.archiveDays;
  // The host's own id: the same host can have another name on another device.
  return { runtime, days, server: serverId ?? hostId, expired: expiredAgents(agents, days, Date.now()) };
}

async function deleteExpired(app: App, { runtime, days, expired }: Awaited<ReturnType<typeof readExpired>>) {
  let deleted = 0;
  let error = "";
  for (const agent of expired) {
    if (app.settings.getState().settings.archiveDays !== days) break; // you just changed your mind
    try {
      await runtime.delete(agent.id);
      deleted++;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      log.warn({ agent: agent.id, err: error }, "an archived agent was not deleted");
    }
  }
  return { deleted, error };
}

/** Asks before the first clean-up of a host. */
export async function askToCleanArchive(app: App, hostId: string) {
  const { expired, days } = await readExpired(app, hostId);
  if (!expired.length) return app.ui.actions.toast(`Nothing was archived more than ${daysText(days)} ago`);
  app.ui.actions.openModal({
    kind: "confirm",
    title: "Delete old archived agents?",
    body: `${expired.length} archived more than ${daysText(days)} ago will be deleted for good. From then on this happens by itself. Settings, Agents changes it.`,
    confirmLabel: `Delete ${expired.length}`,
    action: "archive.clean",
    payload: hostId,
  });
}

/** You agreed: deletes what is old now, and lets later clean-ups go ahead. */
export async function cleanArchive(app: App, hostId: string) {
  const found = await readExpired(app, hostId);
  const { archiveCleanup } = app.settings.getState().settings;
  if (!archiveCleanup.includes(found.server)) app.settings.actions.update({ archiveCleanup: [...archiveCleanup, found.server] });
  const { deleted, error } = await deleteExpired(app, found);
  if (error) throw new Error(`Deleted ${deleted} of ${found.expired.length}: ${error}`);
  app.ui.actions.toast(`Deleted ${deleted} archived agent${deleted === 1 ? "" : "s"}`, "success");
}

export function startArchiveCleanup(app: App, timing = { settle: SETTLE_MS, every: EVERY_MS }): () => void {
  const { ui, store, settings } = app;
  const told = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const sweep = async (hostId: string) => {
    try {
      const found = await readExpired(app, hostId);
      if (!found.expired.length) return;
      if (settings.getState().settings.archiveCleanup.includes(found.server)) return void (await deleteExpired(app, found));
      if (told.has(found.server)) return;
      told.add(found.server);
      const command = activeCommands().find((c) => c.id === "agent.cleanArchive");
      const key = command && !TOUCH ? commandKey(command) : "";
      const n = found.expired.length;
      ui.actions.toast(`${n} agent${n === 1 ? " was" : "s were"} archived over ${daysText(found.days)} ago · ${key ? `${key} deletes them` : "More, Delete old archived agents"}`, "info", 12_000);
    } catch (err) {
      log.warn({ host: hostId, err: String(err) }, "archived agents were not checked");
    }
  };
  const connected = () => Object.values(store.getState().hosts).filter((h) => h.connection.status === "connected").map((h) => h.config.id);
  const arm = (ms: number) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      timer = null;
      if (settings.getState().settings.archiveDays > 0) for (const id of connected()) await sweep(id);
      if (!stopped && !timer) arm(timing.every);
    }, ms);
  };
  let stopped = false;
  let online = new Set<string>();
  const look = () => {
    const now = new Set(connected());
    if ([...now].some((id) => !online.has(id))) arm(timing.settle);
    online = now;
  };
  let { archiveDays } = settings.getState().settings;
  const offSettings = settings.subscribe((s) => {
    if (s.settings.archiveDays === archiveDays) return;
    archiveDays = s.settings.archiveDays;
    arm(timing.settle);
  });
  const offStore = store.subscribe(look);
  look();
  return () => {
    stopped = true;
    offSettings();
    offStore();
    if (timer) clearTimeout(timer);
  };
}
