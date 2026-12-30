/**
 * The New workspace form, as data: which projects and hosts there are, which rows apply, and what
 * creating it takes. Nothing here draws or talks to a daemon.
 */
import { isLocalHostUrl } from "../../config/hosts";
import type { AgentChoice } from "../modals/thinking";
import { NO_PROJECT, projectGroups, type ProjectRef, type SidebarHost } from "../sidebar/model";

/** A project on one host. */
export interface Place extends ProjectRef {
  path: string;
  git: boolean;
  /** Branch checked out in the project's own folder. */
  branch: string | null;
}

export interface ProjectChoice {
  key: string;
  label: string;
  /** Hosts that have it, the one used last first. */
  places: Place[];
  /** Where another host can clone it from: an address, or owner/name on GitHub. */
  repo: string | null;
}

export type Source = { kind: "project"; key: string } | { kind: "folder"; path: string; create: boolean } | { kind: "clone"; repo: string };
export type WorkIn = "worktree" | "directory" | "existing";
export type OpenWith = "agent" | "terminal" | "nothing";
/** Null is the project's main branch. */
export type Start = { kind: "branch"; name: string } | { kind: "pull"; number: number; title: string; forge?: string; projectPath?: string };

export interface Form {
  source: Source | null;
  hostId: string | null;
  /** Folder a clone goes into. */
  into: string;
  /** Null until chosen, so it can follow the project. */
  workIn: WorkIn | null;
  existing: string | null;
  start: Start | null;
  /** Work on the starting branch itself instead of a new one. */
  itself: boolean;
  name: string;
  open: OpenWith;
  /** Null means the default. */
  provider: string | null;
  model: string | null;
  mode: string | null;
  thinking: string | null;
  message: string;
}

export const emptyForm = (): Form => ({
  source: null, hostId: null, into: "", workIn: null, existing: null, start: null, itself: false, name: "",
  open: "agent", provider: null, model: null, mode: null, thinking: null, message: "",
});

/** What is remembered between forms, on this device. */
export interface WorkspaceMemory {
  /** Folder last cloned into, per host. */
  into: Record<string, string>;
  /** Last choice per project. */
  workIn: Record<string, "worktree" | "directory">;
  /** What the last agent was started with, per workspace (keyed like tabs). */
  agent: Record<string, AgentChoice>;
}
export const emptyMemory = (): WorkspaceMemory => ({ into: {}, workIn: {}, agent: {} });

/** "remote:github.com/owner/name" → "owner/name". Other forges need the address itself. */
const repoOfKey = (key: string | undefined) => /^remote:github\.com\/([^/]+\/[^/]+)$/i.exec(key ?? "")?.[1] ?? null;

export function projectChoices(hosts: SidebarHost[]): ProjectChoice[] {
  const byId = new Map(hosts.map((h) => [h.hostId, h]));
  return projectGroups(hosts)
    .filter((g) => g.id !== NO_PROJECT)
    .map((g) => {
      const used = (ref: ProjectRef) => Math.max(0, ...g.items.filter((x) => x.host.hostId === ref.hostId).map((x) => Date.parse(x.w.activityAt ?? x.w.statusEnteredAt ?? x.w.createdAt ?? "") || 0));
      const places = g.projects.flatMap((ref): (Place & { used: number })[] => {
        const p = byId.get(ref.hostId)?.projects[ref.projectId];
        if (!p) return [];
        const own = g.items.find((x) => x.host.hostId === ref.hostId && x.w.workspaceDirectory === p.projectRootPath)?.w;
        return [{ ...ref, path: p.projectRootPath, git: p.projectKind === "git", branch: own?.gitRuntime?.currentBranch ?? null, used: used(ref) }];
      }).sort((a, b) => b.used - a.used);
      const address = g.items.map((x) => x.w.gitRuntime?.remoteUrl).find(Boolean) ?? null;
      const key = g.projects.map((ref) => byId.get(ref.hostId)?.projects[ref.projectId]?.projectKey).find((k) => repoOfKey(k));
      return { key: g.id, label: g.label, places: places.map(({ used: _, ...p }) => p), repo: address ?? repoOfKey(key), used: Math.max(0, ...places.map((p) => p.used)) };
    })
    .filter((c) => c.places.length)
    .sort((a, b) => b.used - a.used || a.label.localeCompare(b.label))
    .map(({ used: _, ...c }) => c);
}

export const choiceOf = (choices: ProjectChoice[], ref: ProjectRef) =>
  choices.find((c) => c.places.some((p) => p.hostId === ref.hostId && p.projectId === ref.projectId));

/** What the project and host chosen so far come to. */
export interface Situation {
  choice: ProjectChoice | null;
  /** The project on the chosen host. */
  place: Place | null;
  /** What has to be cloned first. */
  clone: string | null;
  git: boolean;
  /** Where branches can be looked up: another host's copy will do for a project that is still to be cloned. */
  refs: Place | null;
}

export function situation(form: Pick<Form, "source" | "hostId">, choices: ProjectChoice[]): Situation {
  const { source, hostId } = form;
  if (source?.kind === "clone") return { choice: null, place: null, clone: source.repo, git: true, refs: null };
  const choice = source?.kind === "project" ? choices.find((c) => c.key === source.key) ?? null : null;
  if (!choice) return { choice: null, place: null, clone: null, git: false, refs: null };
  const place = choice.places.find((p) => p.hostId === hostId) ?? null;
  const refs = place ?? choice.places.find((p) => p.git) ?? null;
  return { choice, place, clone: place ? null : choice.repo, git: place ? place.git : !!choice.repo, refs: refs?.git ? refs : null };
}

export interface HostChoice {
  hostId: string;
  label: string;
  ok: boolean;
  note: string;
}

/** Every host, and why nothing can be made on it as things are. It can still be chosen, to see what it needs. */
export function hostChoices(hosts: { hostId: string; label: string; connected: boolean; canClone: boolean }[], source: Source | null, choices: ProjectChoice[]): HostChoice[] {
  return hosts.map(({ hostId, label, connected, canClone }) => {
    const { place, clone, choice } = situation({ source, hostId }, choices);
    const no = (note: string) => ({ hostId, label, ok: false, note });
    if (!connected) return no("not connected");
    if (place || source?.kind === "folder" || !source) return { hostId, label, ok: true, note: "" };
    if (!clone) return no(`does not have ${choice?.label ?? "it"}, and there is no address to clone it from`);
    if (!canClone) return no("its Paseo is too old to clone");
    return { hostId, label, ok: true, note: "will be cloned here" };
  });
}

/** Why a host that was chosen cannot be used, and what to do about it. */
export function hostProblem(host: HostChoice & { connected: boolean; url: string; error?: string }, canSetUp = false): string | null {
  if (host.ok) return null;
  if (host.connected) return `${host.label} cannot be used: ${host.note}.`;
  const why = `${host.label} is not connected${host.error ? ` (${host.error})` : ""}.`;
  if (canSetUp) return `${why} Workspaces on this machine need Paseo running here, which vaseo can set up for you.`;
  return isLocalHostUrl(host.url)
    ? `${why} Paseo has to run on this machine: paseo daemon start. Its password is under Space h h.`
    : `${why} Its address and password are under Space h h.`;
}

/** The folder most of a host's projects are in. */
export function usualFolder(projects: { projectRootPath: string }[]): string | null {
  const counts = new Map<string, number>();
  for (const { projectRootPath: path } of projects) {
    const parent = path.slice(0, path.lastIndexOf("/"));
    if (parent && !/^(\/private)?\/(tmp|var)(\/|$)|\/worktrees(\/|$)/.test(parent)) counts.set(parent, (counts.get(parent) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0]?.[0] ?? null;
}

/** How "owner/name" is cloned: the way most of the host's repositories were. */
export const usualProtocol = (remotes: (string | null | undefined)[]): "ssh" | "https" => {
  const ssh = remotes.filter((r) => r && /^(git@|ssh:)/.test(r)).length;
  return ssh > remotes.filter((r) => r && /^https?:/.test(r)).length ? "ssh" : "https";
};

/** What can be cloned as typed: owner/name, or any git address. */
export function asRepository(text: string): string | null {
  const s = text.trim();
  if (/^[\w.-]+\/[\w.-]+$/.test(s)) return s.replace(/\.git$/, "");
  return /^(https?|ssh|git):\/\/[^\s/]+\/\S+$/.test(s) || /^[\w.-]+@[\w.-]+:\S+$/.test(s) ? s : null;
}
/** Short name for a repository in messages: the last two parts of its address. */
export const repoLabel = (repo: string) => repo.replace(/\.git$/, "").replace(/\/+$/, "").split(/[/:]/).filter(Boolean).slice(-2).join("/");

/** Characters git refuses in branch names become dashes; empty means "let Paseo name it". */
export function branchName(text: string): string {
  return text.trim().replace(/[\s~^:?*[\]\\]+/g, "-").replace(/\.\.+/g, ".").replace(/@\{/g, "-").replace(/\/\/+/g, "/").replace(/^[-/.]+|[-/.]+$/g, "").replace(/\.lock$/, "");
}

export interface Worktree {
  path: string;
  branch: string | null;
}

/** Where a branch is checked out already; git allows that only once. */
export function takenBy(branch: string, place: Place | null, worktrees: Worktree[]): string | null {
  if (place?.branch === branch) return "the project directory";
  const at = worktrees.find((w) => w.branch === branch);
  return at ? `the worktree ${at.path.split("/").pop()}` : null;
}

/** What Work in offers, best first. A repository that is only just being cloned has nobody else in it yet. */
export function workInChoices(s: Situation, worktrees: Worktree[], source: Source | null, remembered?: "worktree" | "directory"): WorkIn[] {
  if (!s.git) return ["directory"];
  const first = remembered ?? (source?.kind === "clone" ? "directory" : "worktree");
  return [first, first === "worktree" ? "directory" : "worktree", ...(worktrees.length ? ["existing" as const] : [])];
}

export type RowId = "project" | "host" | "into" | "workIn" | "existing" | "start" | "branch" | "name" | "open" | "agent" | "model" | "mode" | "thinking" | "message" | "create";

/** The rows that apply, top to bottom. */
export function rowsFor(form: Form, s: Situation, workIn: WorkIn, opts: { taken: boolean; thinking: boolean; modes: boolean }): RowId[] {
  const worktree = s.git && workIn === "worktree";
  const pull = form.start?.kind === "pull";
  return [
    "project", "host",
    ...(s.clone ? ["into" as const] : []),
    ...(s.git ? ["workIn" as const] : []),
    ...(workIn === "existing" ? ["existing" as const] : []),
    ...(worktree && s.refs ? ["start" as const] : []),
    ...(worktree && !pull && !opts.taken && form.start ? ["branch" as const] : []),
    ...(worktree && !pull && !(form.itself && !opts.taken && form.start) ? ["name" as const] : []),
    "open",
    ...(form.open === "agent" ? ["agent" as const, "model" as const, ...(opts.modes ? ["mode" as const] : []), ...(opts.thinking ? ["thinking" as const] : []), "message" as const] : []),
    "create",
  ];
}

/** Everything creating the workspace needs, with nothing left to decide. */
export interface Plan {
  hostId: string;
  label: string;
  clone?: { repo: string; into: string };
  folder?: { path: string; create: boolean };
  place?: { projectId: string; path: string };
  workIn: WorkIn;
  existing?: string;
  start: Start | null;
  itself: boolean;
  name?: string;
  open: OpenWith;
  agent?: { provider: string; modeId?: string; thinkingOptionId?: string };
  message?: string;
}

export function makePlan(form: Form, s: Situation, workIn: WorkIn, agent: Plan["agent"] | null, taken: boolean): Plan | { error: string; row: RowId } {
  const { source, hostId } = form;
  if (!source) return { error: "Choose a project first", row: "project" };
  if (!hostId) return { error: "Choose a host", row: "host" };
  if (s.clone && !form.into.trim()) return { error: "Choose a folder to clone into", row: "into" };
  if (!s.clone && !s.place && source.kind !== "folder") return { error: "This host does not have the project", row: "host" };
  if (workIn === "existing" && !form.existing) return { error: "Choose a worktree", row: "existing" };
  if (form.open === "agent" && !agent) return { error: "No agent is set up on this host", row: "open" };
  const name = branchName(form.name);
  const message = form.message.trim();
  return {
    hostId,
    label: s.choice?.label ?? (source.kind === "folder" ? source.path.split("/").filter(Boolean).pop() ?? source.path : source.kind === "clone" ? repoLabel(source.repo) : "Workspace"),
    ...(s.clone ? { clone: { repo: s.clone, into: form.into.trim() } } : {}),
    ...(source.kind === "folder" ? { folder: { path: source.path, create: source.create } } : {}),
    ...(s.place ? { place: { projectId: s.place.projectId, path: s.place.path } } : {}),
    workIn,
    ...(workIn === "existing" ? { existing: form.existing! } : {}),
    start: workIn === "worktree" ? form.start : null,
    itself: workIn === "worktree" && form.itself && !taken && form.start?.kind === "branch",
    ...(workIn === "worktree" && name ? { name } : {}),
    open: form.open,
    ...(form.open === "agent" ? { agent: agent!, ...(message ? { message } : {}) } : {}),
  };
}
