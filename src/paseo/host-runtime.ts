// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
/**
 * One HostRuntime per configured daemon. This (and the rest of src/paseo/) is the
 * only code that talks to @getpaseo/client, so protocol churn stays contained.
 */
import { createPaseoApi, type PaseoAgent, type PaseoAgentCommandsResult, type PaseoAgentCreateOptions, type PaseoApi } from "@getpaseo/client";
import { DaemonClient, type FetchRecentProviderSessionEntry, type TerminalStreamEvent } from "@getpaseo/client/internal/daemon-client";
import { parseLocalImagePath } from "@getpaseo/protocol/path-utils";
import { CLIENT_CAPS } from "@getpaseo/protocol/client-capabilities";
import type { AgentPermissionResponse } from "@getpaseo/protocol/agent-types";
import type { HostConfig } from "../config/hosts";
import { log } from "../log";
import type { SyncFile } from "../sync";
import { changesKey, timelineKey, type HostTerminal, type SessionStore } from "../stores/session";
import { fileHunks, keepWorkedOut, linesOf, withWorkedOut } from "./file-diff";
import { effectiveMode, repoOfPr, toCheckoutInfo, toDiffFiles, toPrComments, toPrState, type ChangesMode, type DiffFile, type PrComment } from "./changes";
import { MAX_VIEW_BYTES, toDirEntries, toFileContent, type FileContent } from "./files";
import { withAccountNumbers, type UsageReport } from "./usage";
import { usualProtocol, type Plan } from "../ui/new-workspace/model";
import { applyStreamEvent, continues, hydrateTimeline, loadFailed, mergeNewer, prependOlder, resumeCursor, type FetchedPage, type StreamEnvelope } from "./timeline";

/** The oldest daemon this has been written against. Features beyond it are checked one by one. */
export const OLDEST_DAEMON = "0.16";
const TIMELINE_PAGE = 200;
/** Read first when a conversation is opened, so there is something to see; the rest of the page follows. */
const TIMELINE_FIRST = 30;
const POLL_MS = 250;
/** A poll this late means the machine slept, the process was stopped, or the browser froze the tab. */
const WAKE_GAP_MS = 5000;
/** How long the daemon has to answer after that before the connection counts as dead. */
const WAKE_PING_MS = 1500;
/** The daemon answers from its own cache, so this does not ask the vendor each time. */
const USAGE_MS = 60_000;

/** Larger files are not compared here. */
const MAX_DIFF_BYTES = 8 * 1024 * 1024;
const SOURCES_MS = 20_000;

type Unsub = () => void;

/**
 * The public SDK (PaseoApi) plus the low-level DaemonClient it wraps. The SDK's high-level
 * handles don't expose cancel / mode / model, which the CLI and Desktop get from DaemonClient.
 * This mirrors createPaseoClient() from @getpaseo/client (pinned version).
 */
type PaseoClient = PaseoApi & {
  daemon: DaemonClient;
  connect(): Promise<void>;
  close(): Promise<void>;
  getConnectionState(): ReturnType<DaemonClient["getConnectionState"]>;
};

type ClientConfig = Omit<ConstructorParameters<typeof DaemonClient>[0], "clientId" | "clientType"> & { clientId?: string };

function createClient(config: ClientConfig): PaseoClient {
  const daemon = new DaemonClient({
    ...config,
    // Without this a newer daemon archives over its own warnings.
    capabilities: { [CLIENT_CAPS.workspaceArchiveWarnings]: true, ...config.capabilities },
    clientId: config.clientId ?? `vaseo-${crypto.randomUUID()}`, clientType: "cli" });
  const api = createPaseoApi(daemon);
  return {
    ...api,
    daemon,
    connect: () => daemon.connect(),
    close: async () => {
      try {
        await api.dispose();
      } finally {
        await daemon.close();
      }
    },
    getConnectionState: () => daemon.getConnectionState(),
  };
}

interface OpenTimeline {
  refs: number;
  unsubscribe: Unsub | null;
  refetching: boolean;
  /** The history changed while it was being read. */
  again: boolean;
  /** The connection (by its server info) the history was last read on. */
  loadedOn: unknown;
}

/** "@" completion: enough of a tree to find a file, without crawling a monorepo. */
const MENTION_MAX_DIRS = 150;
const MENTION_MAX_FILES = 5000;
const MENTION_CACHE_MS = 60_000;
const IMAGE_MAX_BYTES = 20 * 1024 * 1024;
const IMAGE_CACHE = 24;
const COMMAND_CACHE_MS = 60_000;
const MENTION_SKIP = new Set([
  ".git", "node_modules", "dist", "build", "out", "target", "vendor", ".venv", "venv",
  "__pycache__", ".next", ".nuxt", ".cache", "coverage", ".turbo", ".gradle", ".idea",
]);

export interface PullRequest {
  number: number;
  title: string;
  head: string;
  forge?: string;
  projectPath?: string;
}

/** A conversation a provider keeps on the host that is not an agent in Paseo. */
export type RecentSession = FetchRecentProviderSessionEntry;

/** One of an agent's own slash commands or skills. */
export type AgentCommand = PaseoAgentCommandsResult["commands"][number];

export class HostRuntime {
  readonly id: string;
  private client: PaseoClient | null = null;
  private disposed = false;
  private wired = false;
  private lastStatus: string = "idle";
  private poll: ReturnType<typeof setInterval> | null = null;
  private polledAt = 0;
  private lastSig = "";
  private cleanups: Unsub[] = [];
  private usageTimer: ReturnType<typeof setInterval> | null = null;
  private timelines = new Map<string, OpenTimeline>();
  private homeDir: Promise<string> | null = null;
  /** Images shown lately, oldest first. */
  private imageCache = new Map<string, Promise<Uint8Array>>();
  /** Agents' own commands and skills, kept for COMMAND_CACHE_MS. */
  private commandCache = new Map<string, { at: number; list: Promise<AgentCommand[]> }>();
  /** Workspace file lists for "@" completion, kept for MENTION_CACHE_MS. */
  private mentionCache = new Map<string, { at: number; files: string[] }>();

  constructor(
    private config: HostConfig,
    private readonly store: SessionStore,
  ) {
    this.id = config.id;
  }

  get api(): PaseoClient {
    if (!this.client) throw new Error(`Host ${this.id} not started`);
    return this.client;
  }

  start() {
    if (this.client || this.disposed) return;
    this.openClient();
    this.polledAt = Date.now();
    this.poll = setInterval(() => {
      const late = Date.now() - this.polledAt > WAKE_GAP_MS;
      this.polledAt = Date.now();
      if (late) void this.checkAfterWake();
      this.observeConnection();
    }, POLL_MS);
    this.usageTimer = setInterval(() => this.refreshUsage(), USAGE_MS);
  }

  private openClient() {
    this.client = createClient({
      url: this.config.url,
      password: this.config.password,
      appVersion: "vaseo",
      logger: log,
      connectTimeoutMs: 5000,
      reconnect: { enabled: true, baseDelayMs: 500, maxDelayMs: 10_000 },
    });
    void this.connect();
  }

  /**
   * A connection rarely survives sleep, but nothing says so: the SDK needs two missed heartbeats,
   * about 45 seconds, to notice. So ask right away.
   */
  private async checkAfterWake() {
    const client = this.client;
    if (client?.getConnectionState().status === "connected") {
      try {
        await client.daemon.measureLatency({ timeoutMs: WAKE_PING_MS });
        return;
      } catch {
        log.debug({ host: this.id }, "no answer after waking; reconnecting");
      }
    }
    if (client === this.client) this.redial();
  }

  /** Connects again now. What is open stays open: the SDK restores its subscriptions. */
  private redial() {
    if (!this.client || this.disposed) return;
    const { daemon } = this.client;
    if (daemon.getConnectionState().status !== "connected") return daemon.ensureConnected({ verify: true });
    // What the SDK does when its own check fails; it has no public way to skip that check.
    const sdk = daemon as unknown as { disposeTransport(code: number, reason: string): void; scheduleReconnect(o: { reason: string; immediate: boolean }): void };
    sdk.disposeTransport(1001, "Reconnecting");
    sdk.scheduleReconnect({ reason: "Reconnecting", immediate: true });
    // It can be back before the next poll, which would then see no change.
    this.lastStatus = "connecting";
    this.lastSig = "";
  }

  /** Connects again, with another password or address if `config` has one. */
  reconnect(config: HostConfig) {
    const moved = config.url !== this.config.url;
    const same = !moved && config.password === this.config.password;
    this.config = config;
    if (this.disposed) return;
    if (same && this.client) return this.redial();
    const old = this.client;
    for (const c of this.cleanups.splice(0)) c();
    for (const t of this.timelines.values()) t.unsubscribe?.();
    // Not awaited: over a dead connection, closing waits for answers that never come.
    void old?.close().catch(() => {});
    this.wired = false;
    this.lastStatus = "idle";
    this.lastSig = "";
    if (moved) {
      this.homeDir = null;
      for (const cache of [this.imageCache, this.commandCache, this.mentionCache]) cache.clear();
    }
    this.openClient();
    for (const [agentId, { refs }] of [...this.timelines]) this.listen(agentId, refs);
  }

  private async connect() {
    const client = this.client;
    if (this.disposed || !client) return;
    this.store.actions.setConnection(this.id, { status: "connecting", attempt: 1 });
    try {
      // While the daemon is unreachable the SDK retries internally and this stays pending;
      // progress is mirrored from getConnectionState() by observeConnection().
      await client.connect();
      this.observeConnection();
    } catch (err) {
      if (client !== this.client) return;
      log.warn({ host: this.id, err: String(err) }, "connect rejected");
      this.store.actions.setConnection(this.id, { status: "disconnected", error: errorText(err) });
    }
  }

  /** Mirrors SDK connection state into the store and reacts to (re)connects. */
  private observeConnection() {
    if (!this.client) return;
    const state = this.client.getConnectionState() as ReturnType<PaseoClient["getConnectionState"]> & {
      reason?: string;
      nextRetryAt?: string;
    };
    const sig = JSON.stringify(state);
    if (sig === this.lastSig) return;
    this.lastSig = sig;
    const prev = this.lastStatus;
    this.lastStatus = state.status;
    switch (state.status) {
      case "connecting":
        this.store.actions.setConnection(this.id, { status: "connecting", attempt: state.attempt });
        break;
      case "connected":
        if (prev === "connected") break;
        this.store.actions.setConnection(this.id, { status: "connected" });
        void this.onConnected();
        break;
      case "disconnected":
        this.store.actions.setConnection(this.id, {
          status: "disconnected",
          error: state.reason,
          retryAt: state.nextRetryAt ? Date.parse(state.nextRetryAt) : undefined,
        });
        break;
    }
  }

  private async onConnected() {
    this.readServerInfo();
    // Before anything is waited for. Most are being read already, because their subscription was restored.
    for (const [agentId, t] of this.timelines) if (t.loadedOn !== this.connection()) void this.refetchTimeline(agentId);
    const client = this.client;
    const wiring = !this.wired;
    try {
      if (wiring) {
        this.wired = true;
        await this.wireSubscriptions();
      } else {
        // Owned agent/workspace subscriptions restore themselves; projects don't.
        await this.refreshProjects();
        this.refreshUsage();
      }
    } catch (err) {
      log.error({ host: this.id, err: String(err) }, "wiring subscriptions failed");
      // Cut off halfway: the next connection starts over.
      if (wiring && client && client === this.client && client.getConnectionState().status !== "connected") {
        for (const c of this.cleanups.splice(0)) c();
        this.wired = false;
      }
    }
  }

  /** Differs for every connection made. */
  private connection(): unknown {
    return this.api.daemon.getLastServerInfoMessage();
  }

  /** From the connection itself: /api/status refuses requests without a password header. */
  private readServerInfo() {
    const info = this.api.daemon.getLastServerInfoMessage() as { serverId?: string; version?: string; hostname?: string } | null;
    if (info) this.store.actions.setServerInfo(this.id, { serverId: info.serverId, version: info.version, hostname: info.hostname });
  }

  private async refreshProjects() {
    const { api } = this;
    const res = await api.projects.list();
    if (api !== this.client) return;
    this.store.actions.setProjects(this.id, res.projects);
  }

  private async wireSubscriptions() {
    const a = this.store.actions;
    const api = this.api;

    // An answer that comes after the host got another address is about the wrong daemon.
    const agents = await api.agents.list({ subscribe: {} });
    if (api !== this.client) return;
    a.setAgents(this.id, agents.entries.map((e) => e.agent));
    this.cleanups.push(
      agents.subscription.subscribe({
        snapshot: (s) => a.setAgents(this.id, s.entries.map((e) => e.agent)),
        update: (m) => {
          if (m.type !== "agent_update") return;
          if (m.payload.kind === "upsert") {
            const { id, status } = m.payload.agent;
            const was = this.store.getState().hosts[this.id]?.agents[id]?.status;
            a.upsertAgent(this.id, m.payload.agent);
            if (was === "running" && status !== "running" && this.timelines.has(id)) void this.loadUsage(id);
          }
          else a.removeAgent(this.id, m.payload.agentId);
        },
      }),
    );

    const workspaces = await api.workspaces.list({ subscribe: {} });
    if (api !== this.client) return;
    a.setWorkspaces(this.id, workspaces.entries);
    this.cleanups.push(
      workspaces.subscription.subscribe({
        snapshot: (s) => a.setWorkspaces(this.id, s.entries),
        update: (m) => {
          if (m.type !== "workspace_update") return;
          if (m.payload.kind === "upsert") a.upsertWorkspace(this.id, m.payload.workspace);
          else a.removeWorkspace(this.id, m.payload.id);
        },
      }),
    );

    // Every terminal on the host, so ones started in Paseo or elsewhere show up too. Older daemons
    // cannot list across workspaces; their terminals appear only when vaseo creates them.
    if (api.daemon.getLastServerInfoMessage()?.features?.terminalCollection) {
      const terminals = api.daemon.observeTerminals({});
      this.cleanups.push(
        terminals.subscribe({
          snapshot: (s) => a.setTerminals(this.id, s.terminals as HostTerminal[]),
          update: (m) => {
            if (m.type === "terminals_changed") a.setTerminals(this.id, m.payload.terminals as HostTerminal[]);
          },
          error: (err) => log.warn({ host: this.id, err: String(err) }, "terminal list failed"),
        }),
      );
      this.cleanups.push(() => void terminals.release().catch(() => {}));
    }

    // Daemons without this are asked every USAGE_MS instead.
    if (api.daemon.getLastServerInfoMessage()?.features?.usageReportUpdates) {
      const usage = api.observeEvents(["status.usage_report_changed"]);
      this.cleanups.push(
        usage.subscribe({
          snapshot: () => {},
          update: (m) => {
            if (m.type === "status" && m.payload.status === "usage_report_changed") a.updateUsageReport(this.id, (m.payload as unknown as { report: UsageReport }).report);
          },
        }),
      );
      this.cleanups.push(() => void usage.release().catch(() => {}));
    }

    await this.refreshProjects();
    if (api !== this.client) return;
    const events = api.observeEvents(["project.update"]);
    this.cleanups.push(
      events.subscribe({
        snapshot: () => {},
        update: (m) => {
          if (m.type !== "project.update") return;
          if (m.payload.kind === "upsert") a.upsertProject(this.id, m.payload.project);
          else a.removeProject(this.id, m.payload.projectId);
        },
      }),
    );
    this.cleanups.push(() => void agents.subscription.release().catch(() => {}));
    this.cleanups.push(() => void workspaces.subscription.release().catch(() => {}));
    this.cleanups.push(() => void events.release().catch(() => {}));
  }

  /** Ref-counted live timeline for an agent. Returns a release function. */
  openTimeline(agentId: string): Unsub {
    const entry = this.timelines.get(agentId);
    if (entry) {
      entry.refs++;
    } else {
      this.listen(agentId, 1);
      void this.refetchTimeline(agentId);
      void this.loadUsage(agentId);
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const e = this.timelines.get(agentId);
      if (!e || --e.refs > 0) return;
      e.unsubscribe?.();
      this.timelines.delete(agentId);
    };
  }

  private listen(agentId: string, refs: number) {
    const key = timelineKey(this.id, agentId);
    const entry: OpenTimeline = { refs, unsubscribe: null, refetching: false, again: false, loadedOn: null };
    this.timelines.set(agentId, entry);
    entry.unsubscribe = this.api.agents.ref(agentId).timeline.subscribe((ev) => {
      if (this.timelines.get(agentId) !== entry) return;
      this.store.actions.updateTimeline(key, (t) => applyStreamEvent(t, ev as StreamEnvelope));
      if (entry.refetching && ["replacement", "rewind"].includes(ev.event.type)) entry.again = true;
      if (this.store.getState().timelines[key]?.stale) void this.refetchTimeline(agentId);
    });
  }

  /** Brings a conversation up to date: only what is new where that is possible, else its latest page. */
  async refetchTimeline(agentId: string) {
    const entry = this.timelines.get(agentId);
    if (!entry || entry.refetching) return;
    entry.refetching = true;
    const key = timelineKey(this.id, agentId);
    const known = this.store.getState().timelines[key];
    const cursor = known && resumeCursor(known);
    const first = !known?.entries.length;
    // Holds what comes in until the page is there.
    this.store.actions.updateTimeline(key, (t) => ({ ...t, stale: true }));
    try {
      const { timeline } = this.api.agents.ref(agentId);
      const newer = cursor ? ((await timeline.refetch({ direction: "after", cursor, limit: TIMELINE_PAGE })) as FetchedPage) : null;
      const adds = !!newer && continues(newer);
      const page = adds || newer?.reset ? newer! : ((await timeline.refetch({ direction: "tail", limit: first ? TIMELINE_FIRST : TIMELINE_PAGE })) as FetchedPage);
      if (this.timelines.get(agentId) !== entry) return;
      entry.loadedOn = this.connection();
      this.store.actions.updateTimeline(key, (t) => (adds ? mergeNewer(t, page) : hydrateTimeline(t, page)));
      if (first) void this.loadOlder(agentId, TIMELINE_PAGE - TIMELINE_FIRST);
    } catch (err) {
      // The connection went, not the conversation: it is read again once there is one.
      if (this.timelines.get(agentId) !== entry || this.api.getConnectionState().status !== "connected") return;
      this.store.actions.updateTimeline(key, (t) => loadFailed(t, errorText(err)));
    } finally {
      entry.refetching = false;
      if (entry.again && this.timelines.get(agentId) === entry) {
        entry.again = false;
        this.store.actions.updateTimeline(key, (t) => ({ ...t, epoch: null, stale: true }));
        void this.refetchTimeline(agentId);
      }
    }
  }

  // ── Usage ──

  /** What is used up of every account on this host. `fresh` asks the vendors again. */
  async usageReports(fresh = false): Promise<UsageReport[]> {
    const { reports } = await this.api.daemon.listUsageReports({ forceRefresh: fresh });
    return reports;
  }

  /** The same for the account one agent runs on, into the store. What was known stays when it fails. */
  private async loadUsage(agentId: string) {
    const { daemon } = this.api;
    try {
      let reports: UsageReport[];
      if (daemon.getLastServerInfoMessage()?.features?.usageSources) reports = await withAccountNumbers((await daemon.listUsageReports({ agentId })).reports, () => this.usageReports());
      else {
        // Older daemons only know usage by provider.
        const provider = this.store.getState().hosts[this.id]?.agents[agentId]?.provider;
        reports = (await this.usageReports()).filter((r) => r.id === provider);
      }
      this.store.actions.setUsage(timelineKey(this.id, agentId), reports);
    } catch (err) {
      log.debug({ host: this.id, agentId, err: String(err) }, "no usage");
    }
  }

  private refreshUsage() {
    if (this.lastStatus !== "connected") return;
    for (const agentId of this.timelines.keys()) void this.loadUsage(agentId);
  }

  // ── Agent actions ────────────────────────────────────────────────────────

  send(agentId: string, text: string, options?: { images?: { data: string; mimeType: string }[] }) {
    return this.api.agents.ref(agentId).send(text, options);
  }

  cancel(agentId: string) {
    return this.api.daemon.cancelAgent(agentId);
  }

  setMode(agentId: string, modeId: string) {
    return this.api.daemon.setAgentMode(agentId, modeId);
  }

  setModel(agentId: string, modelId: string | null) {
    return this.api.daemon.setAgentModel(agentId, modelId);
  }

  /** Sets the model's thinking level; null goes back to the model's default ("default" in snapshots). */
  setThinking(agentId: string, thinkingOptionId: string | null) {
    return this.api.daemon.setAgentThinkingOption(agentId, thinkingOptionId);
  }

  archive(agentId: string) {
    return this.api.agents.ref(agentId).archive();
  }

  /**
   * Archives a workspace. It never forces: on older daemons that deletes uncommitted work without
   * asking, and on newer ones it overrides the warnings. Returns the folder when it was kept.
   */
  async archiveWorkspace(workspaceId: string): Promise<{ kept?: string }> {
    const result = await this.api.workspaces.ref(workspaceId).archive();
    if (result.error) throw new Error(result.error);
    if (!result.archivedAt) {
      const why = result.warnings?.map((w) => w.message).filter(Boolean).join(" ");
      throw new Error(`Not archived. ${why || "The host refused without saying why."}`);
    }
    this.store.actions.removeWorkspace(this.id, workspaceId);
    return { kept: (result as { directoryLeftBehind?: { path: string } }).directoryLeftBehind?.path };
  }

  /** What archiving could lose, in words; null when there is nothing (or it can't be told). */
  async archiveRisk(workspaceId: string): Promise<string | null> {
    const ws = this.store.getState().hosts[this.id]?.workspaces[workspaceId];
    const cwd = this.workspaceCwd(workspaceId);
    // Archiving a plain checkout leaves its folder alone.
    if (!cwd || ws?.workspaceKind !== "worktree") return null;
    try {
      const s = (await this.api.daemon.getCheckoutStatus(cwd)) as { isGit?: boolean; isDirty?: boolean | null; hasRemote?: boolean; aheadOfOrigin?: number | null; aheadBehind?: { ahead?: number } | null };
      if (!s.isGit) return null;
      const unpushed = s.aheadOfOrigin ?? s.aheadBehind?.ahead ?? 0;
      const parts = [s.isDirty ? "uncommitted changes" : "", unpushed > 0 ? `${unpushed} commit${unpushed === 1 ? "" : "s"} that may not be pushed` : ""].filter(Boolean);
      return parts.length ? parts.join(" and ") : null;
    } catch {
      return "work that could not be checked, because the host did not answer";
    }
  }

  /** Whether this daemon can clone; older ones cannot. */
  canClone(): boolean {
    return !!this.client?.daemon.getLastServerInfoMessage()?.features?.projectGithubClone;
  }

  /** The home folder on the daemon's machine, for paths that start with ~. */
  async home(): Promise<string> {
    this.homeDir ??= this.api.daemon.listDirectory("/", "~").then((d) => `/${d.path.replace(/^\/+/, "")}`);
    try {
      return await this.homeDir;
    } catch (err) {
      this.homeDir = null;
      throw err;
    }
  }

  /** Repositories on GitHub that match, or why there are none: the host needs a signed-in `gh`. */
  async searchRepositories(query: string): Promise<{ repos: { repo: string; address: string; description: string; isPrivate: boolean }[]; problem?: string }> {
    const r = await this.api.daemon.searchGithubRepositories({ query, limit: 30 });
    if (r.status !== "success") return { repos: [], problem: r.status === "unavailable" ? "GitHub's gh is not installed on this host" : r.status === "unauthenticated" ? "gh is not signed in on this host" : r.error };
    return { repos: r.repositories.map((x) => ({ repo: x.nameWithOwner, address: x.cloneUrl, description: x.description ?? "", isPrivate: x.visibility !== "public" })) };
  }

  /** Clones into a folder, which is made when it is missing. Takes owner/name or any git address. */
  async cloneRepository(repo: string, into: string): Promise<{ projectId: string; path: string }> {
    const remotes = Object.values(this.store.getState().hosts[this.id]?.workspaces ?? {}).map((w) => w.gitRuntime?.remoteUrl);
    const r = await this.api.daemon.cloneGithubProject({ repo, targetDirectory: into, cloneProtocol: usualProtocol(remotes) });
    if (r.error || !r.project) throw new Error(r.error ?? "The daemon did not say where it put the clone");
    await this.refreshProjects();
    return { projectId: r.project.projectId, path: r.project.projectRootPath };
  }

  /** Branches a worktree can start from. */
  async branches(cwd: string, query = ""): Promise<{ branches: { name: string; remote: boolean }[]; main?: string }> {
    const [list, status] = await Promise.all([
      this.api.daemon.getBranchSuggestions({ cwd, limit: 200, ...(query ? { query } : {}) }),
      this.api.daemon.getCheckoutStatus(cwd).catch(() => null),
    ]);
    const remote = new Map((list.branchDetails ?? []).map((b) => [b.name, b.hasRemote !== false]));
    const base = (status as { baseRef?: string | null } | null)?.baseRef ?? undefined;
    return { branches: list.branches.map((name) => ({ name, remote: remote.get(name) ?? true })), main: base ?? ["main", "master"].find((b) => list.branches.includes(b)) };
  }

  /** Open pull requests, or none where the host cannot ask the forge. */
  async pullRequests(cwd: string, query = ""): Promise<PullRequest[]> {
    if (!this.client?.daemon.getLastServerInfoMessage()?.features?.forgeSearch) return [];
    const r = await this.api.daemon.searchForge({ cwd, query, limit: 50, kinds: ["change_request"] });
    if (r.error) return [];
    return (r.items as (PullRequest & { state?: string; headRefName?: string | null })[])
      .filter((x) => !x.state || /^open/i.test(x.state))
      .map((x) => ({ number: x.number, title: x.title, head: x.headRefName ?? "", ...(x.forge ? { forge: x.forge } : {}), ...(x.projectPath ? { projectPath: x.projectPath } : {}) }));
  }

  /** Worktrees Paseo made for a project. */
  async worktrees(cwd: string): Promise<{ path: string; branch: string | null }[]> {
    const r = await this.api.daemon.getPaseoWorktreeList({ cwd });
    return (r.worktrees ?? []).map((w) => ({ path: w.worktreePath, branch: w.branchName ?? null }));
  }

  /** Makes a new workspace in a project's folder, in a worktree that exists, or in a new one. */
  async createWorkspace({ place, workIn, existing, start, itself, name, message }: Pick<Plan, "workIn" | "existing" | "start" | "itself" | "name" | "message"> & { place: { projectId: string; path: string } }): Promise<string> {
    const { projectId, path } = place;
    const source =
      workIn !== "worktree" ? { kind: "directory" as const, projectId, path: existing ?? path }
      : start?.kind === "pull" ? { kind: "worktree" as const, projectId, cwd: path, action: "checkout" as const, checkoutSource: { kind: "change_request" as const, number: start.number, ...(start.forge ? { forge: start.forge } : {}), ...(start.projectPath ? { projectPath: start.projectPath } : {}) } }
      : { kind: "worktree" as const, projectId, cwd: path, action: itself ? ("checkout" as const) : ("branch-off" as const), ...(start ? { refName: start.name } : {}), ...(name && !itself ? { branchName: name } : {}) };
    // The first message also gives the workspace its name.
    const workspace = await this.api.workspaces.create({ source, ...(message ? { firstAgentContext: { prompt: message } } : {}) });
    return workspace.id;
  }

  /** Renames a workspace (its tab title); null goes back to the daemon's own name. */
  setWorkspaceTitle(workspaceId: string, title: string | null) {
    return this.api.workspaces.ref(workspaceId).setTitle(title);
  }

  /** Names an agent; the title Paseo made up from its first message is replaced. */
  async renameAgent(agentId: string, name: string) {
    await this.api.daemon.updateAgent(agentId, { name });
    const agent = this.store.getState().hosts[this.id]?.agents[agentId];
    if (agent) this.store.actions.upsertAgent(this.id, { ...agent, title: name });
  }

  /** Names a terminal for good: programs in it can no longer change its title. */
  async renameTerminal(terminalId: string, title: string) {
    const res = await this.api.daemon.renameTerminal({ terminalId, title });
    if (!res.success) throw new Error(res.error ?? "The terminal was not renamed");
    const terminal = this.store.getState().hosts[this.id]?.terminals[terminalId];
    if (terminal) this.store.actions.addTerminal(this.id, { ...terminal, title });
  }

  /** Pins a workspace (the star Paseo Desktop shows); the daemon also reorders them. */
  setPinned(workspaceId: string, pinned: boolean) {
    return this.api.workspaces.ref(workspaceId).setPinned(pinned);
  }

  /** Clears or sets the mark for finished or failed work that every Paseo client shows. */
  async setRead(workspaceId: string, read: boolean): Promise<void> {
    const { daemon } = this.api;
    if (read) return daemon.clearWorkspaceAttention(workspaceId);
    if (!daemon.getLastServerInfoMessage()?.features?.workspaceMarkUnread) throw new Error("Update Paseo on this host to mark workspaces unread");
    return daemon.markWorkspaceUnread(workspaceId);
  }

  async removeProject(projectId: string) {
    const { removedWorkspaceIds } = await this.api.daemon.removeProject(projectId);
    for (const id of removedWorkspaceIds) this.store.actions.removeWorkspace(this.id, id);
    this.store.actions.removeProject(this.id, projectId);
    return removedWorkspaceIds;
  }

  /** Deletes the agent for good (stopping it if it is running); archive is the undoable version. */
  delete(agentId: string) {
    return this.api.daemon.deleteAgent(agentId);
  }

  async listAgentsForDeletion() {
    const api = this.api;
    const agents: PaseoAgent[] = [];
    let cursor: string | undefined;
    do {
      const { entries, pageInfo } = await api.agents.list({
        filter: { includeArchived: true, includeBackground: api.daemon.supportsBackgroundWorkspaces() },
        page: { limit: 200, cursor },
      });
      agents.push(...entries.map((entry) => entry.agent));
      cursor = pageInfo.nextCursor ?? undefined;
    } while (cursor);
    return { agents, serverId: api.daemon.getLastServerInfoMessage()?.serverId };
  }

  async createTerminal(workspaceId: string, command?: string, args?: string[], name?: string): Promise<string> {
    const handle = await this.api.workspaces.ref(workspaceId).terminals.create({ command, args, name });
    this.store.actions.addTerminal(this.id, { id: handle.id, workspaceId, name: name ?? handle.current()?.name ?? "Terminal" });
    return handle.id;
  }

  async killTerminal(terminalId: string) {
    await this.api.terminals.ref(terminalId).kill();
    this.store.actions.removeTerminal(this.id, terminalId);
  }

  /**
   * Shows a terminal here: replays what is on it, then follows it live. A terminal has one size,
   * set by whichever client claimed it last, so the pane claims when it is shown or used and only
   * updates while it still owns the size.
   */
  async attachTerminal(
    terminalId: string,
    size: { rows: number; cols: number },
    write: (event: TerminalStreamEvent) => void,
    end: (error?: string) => void,
    signal: AbortSignal,
  ) {
    const { daemon } = this.api;
    const resize = (cols: number, rows: number, intent: "claim" | "update" = "update") =>
      daemon.sendTerminalInput(terminalId, { type: "resize", cols, rows, intent });
    resize(size.cols, size.rows, "claim");
    const subscription = daemon.observeTerminal(terminalId, write, { signal });
    subscription.subscribe({
      snapshot: (payload) => {
        if (payload.error) end(payload.error);
      },
      update: (event) => {
        if (event.type === "terminal_stream_exit") end(event.payload.error);
      },
      error: (err) => end(errorText(err)),
    });
    try {
      const ready = await subscription.ready;
      if (ready.error) throw new Error(ready.error);
      signal.throwIfAborted();
      return { resize, write: (text: string) => void daemon.sendTerminalInput(terminalId, { type: "input", data: text }) };
    } catch (err) {
      void subscription.release().catch(() => {});
      throw err;
    }
  }

  respondToPermission(agentId: string, requestId: string, response: AgentPermissionResponse) {
    return this.api.agents.ref(agentId).respondToPermission({ requestId, response });
  }

  /** Creates an agent inside a workspace (falls back to its directory). */
  /** In a workspace the agent runs there, so `cwd` is only needed when no workspace is given. */
  async createAgent(opts: { workspaceId?: string; cwd?: string } & Omit<PaseoAgentCreateOptions, "cwd">) {
    const { workspaceId, cwd, ...rest } = opts;
    if (workspaceId) return this.api.workspaces.ref(workspaceId).agents.create(rest);
    if (!cwd) throw new Error("createAgent needs a workspace or a cwd");
    return this.api.agents.create({ ...rest, cwd });
  }

  /**
   * Sessions of one provider that are not agents yet, latest first: in one folder, or on the whole host.
   * One provider at a time, so a slow or missing one does not hold up the rest.
   */
  async recentSessions(ask: { provider: string; limit: number; cwd?: string; query?: string }): Promise<{ sessions: RecentSession[]; imported: number; error: string | null }> {
    const { provider, ...rest } = ask;
    const r = await this.api.daemon.fetchRecentProviderSessions({ providers: [provider], ...rest });
    return { sessions: r.entries, imported: r.filteredAlreadyImportedCount ?? 0, error: r.providerErrors?.find((e) => e.provider === provider)?.message.trim() ?? null };
  }

  /** Makes an agent of a session, with its history. Without a target the daemon finds or makes a workspace for its folder. */
  async importSession(session: RecentSession, target: { workspaceId?: string; newWorkspace?: true } = {}): Promise<PaseoAgent> {
    const { providerId, providerHandleId, cwd } = session;
    if (!cwd) throw new Error("This session does not say which folder it ran in");
    const agent = await this.api.daemon.importAgent({ providerId, providerHandleId, cwd, ...target });
    // Its tab would be taken for a dead one until the daemon's own update comes.
    this.store.actions.upsertAgent(this.id, agent);
    return agent;
  }

  /**
   * Opens a directory as a workspace (Desktop's "Add folder"). `create` makes the
   * directory first when it doesn't exist yet.
   */
  async openFolder(cwd: string, create = false) {
    try {
      const handle = await this.api.workspaces.open({ cwd });
      await this.refreshProjects();
      return handle;
    } catch (err) {
      if (!create) throw err;
      const cut = cwd.lastIndexOf("/");
      if (cut <= 0) throw err;
      await this.api.daemon.createProjectDirectory({ parentPath: cwd.slice(0, cut) || "/", name: cwd.slice(cut + 1) });
      const handle = await this.api.workspaces.open({ cwd });
      await this.refreshProjects();
      return handle;
    }
  }

  /** The directory the workspace's checkout lives in. */
  private workspaceCwd(workspaceId: string): string | null {
    const ws = this.store.getState().hosts[this.id]?.workspaces[workspaceId];
    return ws?.workspaceDirectory ?? ws?.projectRootPath ?? null;
  }

  /**
   * Loads the workspace's diff for the current comparison mode and, on request, its
   * pull-request state and branch facts. The diff is cheap (git on the daemon); PR state
   * hits the forge API, so callers ask for it on open and on refresh, not on every poll.
   * With no explicit mode, a branch that has a PR is compared against its base.
   */
  async loadChanges(workspaceId: string, opts: { pr?: boolean; mode?: ChangesMode } = {}) {
    const key = changesKey(this.id, workspaceId);
    const cwd = this.workspaceCwd(workspaceId);
    const a = this.store.actions;
    if (!cwd) {
      a.updateChanges(key, (c) => ({ ...c, loading: false, error: "This workspace has no directory" }));
      return;
    }
    if (opts.mode) a.updateChanges(key, (c) => ({ ...c, mode: opts.mode! }));
    a.updateChanges(key, (c) => ({ ...c, loading: true, cwd, ...(opts.pr ? { prLoading: true } : {}) }));
    const readDiff = async (mode: ChangesMode) => toDiffFiles((await this.api.daemon.getCheckoutDiff(cwd, { mode })) as never);
    const current = () => this.store.getState().changes[key]!;
    try {
      const mode = effectiveMode(current());
      const [diff, pr, info] = await Promise.all([
        readDiff(mode),
        opts.pr ? this.api.daemon.checkoutPrStatus(cwd).then((p) => toPrState(p as never)).catch(() => null) : Promise.resolve(undefined),
        opts.pr ? this.api.daemon.getCheckoutStatus(cwd).then((p) => toCheckoutInfo(p as never)).catch(() => null) : Promise.resolve(undefined),
      ]);
      a.updateChanges(key, (c) => ({
        ...c,
        cwd,
        loading: false,
        files: keepWorkedOut(c.files, diff.files, mode),
        error: diff.error,
        diffTooLarge: diff.diffTooLarge,
        fetchedAt: Date.now(),
        ...(opts.pr ? { pr: pr ?? null, prLoading: false, prLoaded: true, checkout: info ?? c.checkout } : {}),
      }));
      // A PR just appeared and the user hasn't chosen a comparison: show the PR's changes.
      if (opts.pr && pr && current().mode === null) {
        const again = await readDiff("base");
        a.updateChanges(key, (c) => ({ ...c, files: again.files, error: again.error, diffTooLarge: again.diffTooLarge }));
      }
    } catch (err) {
      a.updateChanges(key, (c) => ({ ...c, loading: false, prLoading: false, error: errorText(err) }));
    }
  }

  private workingOut = new Map<string, Promise<void>>();
  /** What several files' diffs are worked out from. Kept for a while: a file is checked against the daemon's own counts. */
  private sources = new Map<string, { mode: ChangesMode; at: number; commits: Promise<{ sha: string; isOnBase?: boolean; files: { path: string }[] }[]>; uncommitted: () => Promise<DiffFile[]> }>();

  /**
   * Fills in a diff the daemon left out of a large comparison. Does nothing for other files, or when
   * it was done less than `maxAge` ms ago.
   */
  loadFileDiff(workspaceId: string, path: string, maxAge = Infinity): Promise<void> {
    const key = changesKey(this.id, workspaceId);
    const cwd = this.workspaceCwd(workspaceId);
    const state = this.store.getState().changes[key];
    const file = state?.files.find((f) => f.path === path);
    if (!cwd || !state || !file || (file.status !== "too_large" && !file.workedOut)) return Promise.resolve();
    if (file.workedOut && Date.now() - file.workedOut.at < maxAge) return Promise.resolve();
    const mode = effectiveMode(state);
    // With the counts: once the file has changed, the answer to the last question does not help.
    const id = `${key}:${mode}:${file.additions}:${file.deletions}:${path}`;
    const running = this.workingOut.get(id);
    if (running) return running;
    const work = this.workOutDiff(key, cwd, file, mode).finally(() => this.workingOut.delete(id));
    this.workingOut.set(id, work);
    return work;
  }

  private async workOutDiff(key: string, cwd: string, file: DiffFile, mode: ChangesMode) {
    const { daemon } = this.api;
    let shared = this.sources.get(key);
    if (!shared || shared.mode !== mode || Date.now() - shared.at > SOURCES_MS) {
      const commits = mode === "uncommitted" ? Promise.resolve([]) : daemon.listCheckoutCommits(cwd).then((r) => r.commits);
      commits.catch(() => {}); // reported by the file that needs them
      let read: Promise<DiffFile[]> | null = null;
      shared = { mode, at: Date.now(), commits, uncommitted: () => (read ??= daemon.getCheckoutDiff(cwd, { mode: "uncommitted" }).then((r) => toDiffFiles(r as never).files)) };
      this.sources.set(key, shared);
    }
    const { commits, uncommitted } = shared;
    const hunks = await fileHunks(file, mode, {
      read: async () => {
        const f = await daemon.readFile(cwd, file.path, undefined, MAX_DIFF_BYTES);
        if (f.kind !== "text" || f.size > f.bytes.length) throw new Error("Not a text that can be compared");
        return linesOf(new TextDecoder().decode(f.bytes));
      },
      uncommitted: async () => {
        const found = (await uncommitted()).find((f) => f.path === file.path);
        return !found ? null : found.status ? undefined : found.hunks;
      },
      commits: async () => (await commits).filter((c) => !c.isOnBase && c.files.some((f) => f.path === file.path)).map((c) => c.sha),
      commit: async (sha) => {
        const { file: one } = await daemon.getCommitFileDiff(cwd, sha, file.path);
        return one && !one.oldPath ? toDiffFiles({ files: [one as never] }).files[0]!.hunks : null;
      },
    }).catch((err) => {
      log.warn({ path: file.path, err: errorText(err) }, "could not work out a diff");
      return null;
    });
    if (!hunks) this.sources.delete(key); // it may have been out of date
    this.store.actions.updateChanges(key, (c) => (effectiveMode(c) !== mode ? c : {
      ...c,
      files: c.files.map((f) => {
        // It may have changed meanwhile; that is asked for on its own.
        if (f.path !== file.path || f.additions !== file.additions || f.deletions !== file.deletions || (f.status !== "too_large" && !f.workedOut)) return f;
        return withWorkedOut(f, mode, hunks, Date.now());
      }),
    }));
  }

  /** Reviews and comments of the workspace's pull request. */
  async loadPrTimeline(workspaceId: string): Promise<{ items: PrComment[]; error?: string }> {
    const pr = this.store.getState().changes[changesKey(this.id, workspaceId)]?.pr;
    const cwd = this.workspaceCwd(workspaceId);
    const repo = pr ? repoOfPr(pr.url) : null;
    if (!cwd || !pr?.number || !repo) return { items: [] };
    try {
      const res = await this.api.daemon.pullRequestTimeline({ cwd, prNumber: pr.number, ...repo });
      return res.error ? { items: [], error: res.error.message || "The host could not read this pull request's comments." } : { items: toPrComments(res.items) };
    } catch (err) {
      return { items: [], error: errorText(err) };
    }
  }

  /** The settings file in the home folder of this host's user. */
  syncFile(): SyncFile {
    const daemon = () => this.api.daemon;
    const cwd = "~";
    const [dir, name] = [".config/vaseo", "sync.json"];
    return {
      read: async () => {
        const parent = await daemon().listDirectory(cwd, dir).catch(() => null);
        if (!parent?.entries.some((e) => e.name === name)) return null;
        const f = await daemon().readFile(cwd, `${dir}/${name}`);
        return { text: new TextDecoder().decode(f.bytes), modifiedAt: f.modifiedAt, revision: f.revision };
      },
      write: async (content, over) => {
        let base = over;
        if (!base) {
          await daemon().createFileEntry({ cwd, parentPath: ".", name: ".config", kind: "directory" }).catch(() => {});
          await daemon().createFileEntry({ cwd, parentPath: ".config", name: "vaseo", kind: "directory" }).catch(() => {});
          const made = await daemon().createFileEntry({ cwd, parentPath: dir, name, kind: "file" });
          if (!made.success) return false; // another device made it first
          const f = await daemon().readFile(cwd, `${dir}/${name}`);
          base = { modifiedAt: f.modifiedAt, revision: f.revision };
        }
        const res = await daemon().writeFile({ cwd, path: `${dir}/${name}`, content, expectedModifiedAt: base.modifiedAt, expectedRevision: base.revision });
        if (res.status === "error") throw new Error(res.error);
        return res.status === "written";
      },
    };
  }

  /** Lists one directory of the workspace ("" is the root) into the Files tab's cache. */
  async listDir(workspaceId: string, path = "") {
    const key = changesKey(this.id, workspaceId);
    const cwd = this.workspaceCwd(workspaceId);
    const a = this.store.actions;
    const put = (listing: { entries: ReturnType<typeof toDirEntries>; loading: boolean; error: string | null }) =>
      a.updateFiles(key, (f) => ({ ...f, cwd, listings: { ...f.listings, [path]: listing } }));
    const prev = this.store.getState().files[key]?.listings[path];
    if (!cwd) return put({ entries: [], loading: false, error: "This workspace has no directory" });
    put({ entries: prev?.entries ?? [], loading: true, error: null });
    try {
      const dir = await this.api.daemon.listDirectory(cwd, path || ".");
      put({ entries: toDirEntries(dir as never), loading: false, error: null });
    } catch (err) {
      put({ entries: prev?.entries ?? [], loading: false, error: errorText(err) });
    }
  }

  /**
   * Every file path in the workspace, for "@" completion. The daemon lists one directory at a
   * time, so this walks the tree once (a few directories at a time), skips the heavy folders,
   * and caches the result briefly: typing "@" must not hit the daemon on every keystroke.
   */
  async mentionFiles(workspaceId: string): Promise<string[]> {
    const cached = this.mentionCache.get(workspaceId);
    if (cached && Date.now() - cached.at < MENTION_CACHE_MS) return cached.files;
    const cwd = this.workspaceCwd(workspaceId);
    if (!cwd) return [];
    const files: string[] = [];
    let queue: string[] = [""];
    let dirs = 0;
    while (queue.length && dirs < MENTION_MAX_DIRS && files.length < MENTION_MAX_FILES) {
      const batch = queue.splice(0, 8);
      dirs += batch.length;
      const listings = await Promise.all(
        batch.map((dir) => this.api.daemon.listDirectory(cwd, dir || ".").catch(() => null)),
      );
      for (const listing of listings) {
        if (!listing) continue;
        for (const e of toDirEntries(listing as never)) {
          if (e.kind === "directory") {
            if (!MENTION_SKIP.has(e.name)) queue.push(e.path);
          } else if (files.length < MENTION_MAX_FILES) {
            files.push(e.path);
          }
        }
      }
    }
    this.mentionCache.set(workspaceId, { at: Date.now(), files });
    return files;
  }

  /**
   * The slash commands and skills an agent has loaded. Its provider answers, which can mean starting
   * it first, so the answer is kept for a while; a failure is not.
   */
  agentCommands(agentId: string): Promise<AgentCommand[]> {
    const cached = this.commandCache.get(agentId);
    if (cached && Date.now() - cached.at < COMMAND_CACHE_MS) return cached.list;
    const list = this.api.agents.ref(agentId).commands().then(({ commands, error }) => {
      if (error && !/not support/i.test(error)) throw new Error(error);
      return commands.map((c) => ({ ...c, name: c.name.replace(/^\//, "") }));
    });
    this.commandCache.set(agentId, { at: Date.now(), list });
    list.catch(() => this.commandCache.get(agentId)?.list === list && this.commandCache.delete(agentId));
    return list;
  }

  /** Reads a file for the viewer; large files come back truncated. */
  async readFile(workspaceId: string, path: string): Promise<FileContent> {
    const cwd = this.workspaceCwd(workspaceId);
    if (!cwd) return { kind: "error", message: "This workspace has no directory" };
    try {
      return toFileContent((await this.api.daemon.readFile(cwd, path, undefined, MAX_VIEW_BYTES)) as never);
    } catch (err) {
      return { kind: "error", message: errorText(err) };
    }
  }

  /**
   * The bytes of an image in a conversation: a file on the daemon's machine (a path, or a file: address),
   * or a data: address. Relative paths start at `cwd`.
   */
  imageBytes(source: string, cwd: string | null | undefined): Promise<Uint8Array> {
    const key = `${cwd ?? ""}\n${source}`;
    const cached = this.imageCache.get(key);
    const bytes = cached ?? this.readImage(source, cwd);
    this.imageCache.delete(key);
    this.imageCache.set(key, bytes);
    if (this.imageCache.size > IMAGE_CACHE) this.imageCache.delete(this.imageCache.keys().next().value!);
    if (!cached) bytes.catch(() => this.imageCache.delete(key));
    return bytes;
  }

  /** All of a file in a workspace, up to the size of the largest image. */
  async fileBytes(workspaceId: string, path: string): Promise<Uint8Array> {
    const cwd = this.workspaceCwd(workspaceId);
    if (!cwd) throw new Error("This workspace has no directory");
    return (await this.api.daemon.readFile(cwd, path, undefined, IMAGE_MAX_BYTES)).bytes;
  }

  /** An image file in a workspace. */
  workspaceImage(workspaceId: string, path: string): Promise<Uint8Array> {
    return this.readImage(path, this.workspaceCwd(workspaceId));
  }

  private async readImage(source: string, cwd: string | null | undefined): Promise<Uint8Array> {
    if (/^data:/i.test(source)) {
      const data = /^data:image\/[^,]*;base64,(.*)$/is.exec(source)?.[1];
      if (!data) throw new Error("this image is not readable");
      return Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    }
    const at = parseLocalImagePath(source);
    if (!at || at.kind === "unc") throw new Error("this image is not a file on the host");
    const cut = at.path.lastIndexOf("/") + 1;
    // The daemon reads inside a folder it is given; for a full path that is the image's own.
    const [folder, path] = at.kind === "relative" ? [cwd, at.path] : [at.path.slice(0, cut), at.path.slice(cut)];
    if (!folder) throw new Error("this image has no folder to start from");
    return (await this.api.daemon.readFile(folder, path, undefined, IMAGE_MAX_BYTES)).bytes;
  }

  /** Creates a pull request for the workspace's branch; the daemon derives title and body. */
  async createPr(workspaceId: string) {
    const cwd = this.workspaceCwd(workspaceId);
    if (!cwd) throw new Error("This workspace has no directory");
    const payload = await this.api.daemon.checkoutPrCreate(cwd, {});
    if (payload.error) throw new Error(payload.error.message);
    return { url: payload.url, number: payload.number };
  }

  /** Directory names inside an absolute path, for path completion (daemon-side, so remote hosts work). */
  async listDirs(path: string): Promise<string[]> {
    const dir = await this.api.daemon.listDirectory("/", path);
    return dir.entries.filter((e) => e.kind === "directory").map((e) => e.name);
  }

  providers() {
    return this.api.providers.snapshot();
  }

  /**
   * Forks an agent's conversation into a new agent in the same workspace, the way
   * Desktop's "fork in new tab" does: the daemon projects the timeline into a
   * chat-history attachment, and the new agent starts with it.
   *
   * `onto` runs the copy on another provider and model: a live agent can't change
   * provider in place, so a model from another provider continues the conversation in
   * a new agent. Thinking and options belong to the model and provider left behind,
   * so they stay; the mode comes along when the target offers it.
   */
  async fork(agentId: string, onto?: { provider: string; model: string; modes: { id: string }[] }): Promise<string> {
    const agent = this.store.getState().hosts[this.id]?.agents[agentId];
    if (!agent) throw new Error("Agent not found");
    if (!agent.workspaceId) throw new Error("This agent has no workspace to fork into");
    const payload = await this.api.daemon.buildAgentForkContext(agentId);
    if (!payload.attachment) throw new Error("The daemon returned no conversation to fork");
    const handle = await this.api.workspaces.ref(agent.workspaceId).agents.create({
      config: onto
        ? {
            provider: `${onto.provider}/${onto.model}`,
            ...(agent.currentModeId && onto.modes.some((m) => m.id === agent.currentModeId) ? { modeId: agent.currentModeId } : {}),
          }
        : sameSetup(agent),
      attachments: [payload.attachment],
    });
    return handle.id;
  }

  /** A new agent beside this one, set up the same but knowing nothing of its conversation. */
  async startFresh(agentId: string): Promise<string> {
    const agent = this.store.getState().hosts[this.id]?.agents[agentId];
    if (!agent) throw new Error("Agent not found");
    if (!agent.workspaceId) throw new Error("This agent has no workspace to start another one in");
    const handle = await this.createAgent({ workspaceId: agent.workspaceId, config: sameSetup(agent) });
    // Its tab would be taken for a dead one until the daemon's own update comes.
    const fresh = handle.current();
    if (fresh && !this.store.getState().hosts[this.id]?.agents[fresh.id]) this.store.actions.upsertAgent(this.id, fresh);
    return handle.id;
  }

  /**
   * Starts a side conversation: the agent's conversation is forked, and `question` is the
   * fork's first turn. The fork is left running so the user can ask more, and the real
   * conversation never sees any of it.
   *
   * The question goes in as the creation prompt: a `run()` on a fresh fork races the session
   * loading its history attachment (it answered as if the conversation were empty).
   */
  async openSideChat(agentId: string, question: string): Promise<string> {
    const agent = this.store.getState().hosts[this.id]?.agents[agentId];
    if (!agent) throw new Error("Agent not found");
    if (!agent.workspaceId) throw new Error("This agent has no workspace to fork into");
    const payload = await this.api.daemon.buildAgentForkContext(agentId);
    if (!payload.attachment) throw new Error("The daemon returned no conversation to fork");
    const handle = await this.api.workspaces.ref(agent.workspaceId).agents.create({
      config: sameSetup(agent),
      attachments: [payload.attachment],
      prompt: question,
    });
    return handle.id;
  }

  /** Ends a side conversation by archiving its fork. */
  endSideChat(agentId: string) {
    return this.api.agents.ref(agentId).archive();
  }

  listModels(provider: string) {
    return this.api.providers.listModels(provider);
  }

  /** Pages backwards from the oldest loaded entry. */
  async loadOlder(agentId: string, limit = TIMELINE_PAGE) {
    const key = timelineKey(this.id, agentId);
    const t = this.store.getState().timelines[key];
    if (!t || !t.hasOlder || t.loadingOlder || !t.startCursor) return;
    this.store.actions.updateTimeline(key, (s) => ({ ...s, loadingOlder: true }));
    try {
      const page = await this.api.agents
        .ref(agentId)
        .timeline.refetch({ direction: "before", cursor: t.startCursor as never, limit });
      // Read again in full meanwhile: this page no longer joins on to it.
      this.store.actions.updateTimeline(key, (s) => (s.startCursor?.seq === t.startCursor!.seq ? prependOlder(s, page as FetchedPage) : { ...s, loadingOlder: false }));
      if (this.store.getState().timelines[key]?.stale) void this.refetchTimeline(agentId);
    } catch (err) {
      const gone = this.client?.getConnectionState().status !== "connected";
      this.store.actions.updateTimeline(key, (s) => ({ ...s, loadingOlder: false, ...(gone ? {} : { lastError: errorText(err) }) }));
    }
  }

  async dispose() {
    this.disposed = true;
    if (this.poll) clearInterval(this.poll);
    if (this.usageTimer) clearInterval(this.usageTimer);
    for (const t of this.timelines.values()) t.unsubscribe?.();
    this.timelines.clear();
    for (const c of this.cleanups.splice(0)) c();
    // Terminals stay: they belong to the daemon, and Paseo may have them open.
    await this.client?.close().catch(() => {});
    this.client = null;
  }
}

export function isVersionSkewed(version: string | null): boolean {
  const parts = (v: string) => v.replace(/^v/, "").split(".").map((n) => Number.parseInt(n, 10) || 0) as [number, number];
  if (!version) return false;
  const [major, minor] = parts(version);
  const [oldMajor, oldMinor] = parts(OLDEST_DAEMON);
  return major < oldMajor || (major === oldMajor && minor < oldMinor);
}

/** What another agent is created with to be like this one. */
function sameSetup(agent: Pick<PaseoAgent, "provider" | "model" | "currentModeId" | "thinkingOptionId" | "options">) {
  return {
    // The high-level create takes "provider/model" in one field.
    provider: agent.model ? `${agent.provider}/${agent.model}` : agent.provider,
    ...(agent.currentModeId ? { modeId: agent.currentModeId } : {}),
    ...(agent.thinkingOptionId ? { thinkingOptionId: agent.thinkingOptionId } : {}),
    ...(agent.options ? { options: agent.options } : {}),
  };
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
