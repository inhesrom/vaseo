// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { loadHosts, saveHosts, type HostConfig, type HostsFile } from "../config/hosts";
import type { SessionStore } from "../stores/session";
import type { SyncFile } from "../sync";
import { HostRuntime } from "./host-runtime";

/** Owns all HostRuntimes and keeps hosts.json in sync with the store. */
export class RuntimeManager {
  private runtimes = new Map<string, HostRuntime>();
  private file: HostsFile;
  /** Write hosts.json on changes (off for tests/scripts that pass their own hosts). */
  private readonly persist: boolean;

  constructor(
    private readonly store: SessionStore,
    opts: { hostsFile?: HostsFile; extraHost?: HostConfig; persist?: boolean } = {},
  ) {
    this.persist = opts.persist ?? !opts.hostsFile;
    this.file = opts.hostsFile ?? loadHosts();
    if (opts.extraHost && !this.file.hosts.some((h) => h.id === opts.extraHost!.id)) {
      this.file = { ...this.file, hosts: [...this.file.hosts, opts.extraHost] };
    }
  }

  start(activeHostId?: string) {
    for (const host of this.file.hosts) this.ensure(host);
    this.store.actions.setActiveHost(activeHostId ?? this.file.defaultHostId);
  }

  private hostListeners = new Set<() => void>();
  /** Called after hosts are added, changed or removed. */
  onHostsChanged(fn: () => void): () => void {
    this.hostListeners.add(fn);
    return () => this.hostListeners.delete(fn);
  }
  private saved() {
    if (this.persist) saveHosts(this.file);
    for (const fn of this.hostListeners) fn();
  }

  /** The host that keeps the synced settings: this machine's own, else the first one. */
  syncHostId(): string | undefined {
    return (this.file.hosts.find((h) => h.id === "page" || h.id === "local") ?? this.file.hosts[0])?.id;
  }
  syncFile(): SyncFile | null {
    const id = this.syncHostId();
    return (id && this.runtimes.get(id)?.syncFile()) || null;
  }

  hosts(): HostConfig[] {
    return this.file.hosts;
  }

  get(hostId: string): HostRuntime | undefined {
    return this.runtimes.get(hostId);
  }

  private ensure(host: HostConfig) {
    if (this.runtimes.has(host.id)) return;
    this.store.actions.addHost(host);
    const rt = new HostRuntime(host, this.store);
    this.runtimes.set(host.id, rt);
    rt.start();
  }

  addHost(host: HostConfig) {
    this.file = { ...this.file, hosts: [...this.file.hosts.filter((h) => h.id !== host.id), host] };
    this.saved();
    this.ensure(host);
  }

  setDefaultHost(hostId: string) {
    if (this.file.defaultHostId === hostId || !this.file.hosts.some((h) => h.id === hostId)) return;
    this.file = { ...this.file, defaultHostId: hostId };
    this.saved();
  }

  /** Renames a host in hosts.json and the live store (the connection is untouched). */
  renameHost(hostId: string, label: string) {
    const host = this.file.hosts.find((h) => h.id === hostId);
    if (!host) return;
    const name = label.trim() || host.url;
    if (name === host.label) return;
    const next = { ...host, label: name };
    this.file = { ...this.file, hosts: this.file.hosts.map((h) => (h.id === hostId ? next : h)) };
    this.saved();
    this.store.actions.setHostConfig(hostId, next);
  }

  /** Changes a host in place, so what is open on it stays open; connects again when the address or password is new. */
  editHost(hostId: string, change: Pick<HostConfig, "label" | "url" | "password">) {
    const host = this.file.hosts.find((h) => h.id === hostId);
    if (!host) return;
    const moved = change.url !== host.url;
    const redial = moved || change.password !== host.password;
    if (!redial && change.label === host.label) return;
    this.updateHost(hostId, change);
    if (!redial) return;
    if (moved) this.store.actions.resetHost(hostId);
    // As in setPassword: an old refusal must not ask for the password again.
    this.store.actions.setConnection(hostId, { status: "connecting", attempt: 1 });
    this.reconnectHost(hostId);
  }

  /** Remembers a host's password on this device and connects with it. */
  setPassword(hostId: string, password: string) {
    // The old refusal is over; leaving it up would ask again before the new password is even tried.
    this.store.actions.setConnection(hostId, { status: "connecting", attempt: 1 });
    this.updateHost(hostId, { password });
    this.reconnectHost(hostId);
  }

  /** "Forget this device": drops the stored password and the connection that used it. */
  async forgetPassword(hostId: string) {
    this.updateHost(hostId, { password: undefined });
    this.reconnectHost(hostId);
  }

  private updateHost(hostId: string, change: Partial<HostConfig>) {
    const host = this.file.hosts.find((h) => h.id === hostId);
    if (!host) return;
    const next = { ...host, ...change };
    this.file = { ...this.file, hosts: this.file.hosts.map((h) => (h.id === hostId ? next : h)) };
    this.saved();
    this.store.actions.setHostConfig(hostId, next);
  }

  /** Drops the connection and dials again (the SDK also retries on its own). Open conversations stay open. */
  reconnectHost(hostId: string) {
    const config = this.file.hosts.find((h) => h.id === hostId);
    if (config) this.runtimes.get(hostId)?.reconnect(config);
  }

  async removeHost(hostId: string) {
    const hosts = this.file.hosts.filter((h) => h.id !== hostId);
    this.file = { defaultHostId: this.file.defaultHostId === hostId ? hosts[0]?.id ?? "local" : this.file.defaultHostId, hosts };
    this.saved();
    await this.runtimes.get(hostId)?.dispose();
    this.runtimes.delete(hostId);
    this.store.actions.removeHost(hostId);
  }

  async disposeAll() {
    await Promise.all([...this.runtimes.values()].map((r) => r.dispose()));
    this.runtimes.clear();
  }
}
