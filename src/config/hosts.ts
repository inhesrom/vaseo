// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "#platform";
import { dirname, join } from "node:path";
import { pageDaemon } from "#platform";
import { HOSTS_FILE, PASEO_HOME } from "./paths";

export interface HostConfig {
  /** Stable local id ("local" for the auto-detected daemon). */
  id: string;
  label: string;
  /** WebSocket URL ending in /ws. */
  url: string;
  password?: string;
}

export interface HostsFile {
  defaultHostId: string;
  hosts: HostConfig[];
}

/**
 * Whether a daemon runs on this machine. Paths only exist here for a local daemon, so the
 * "open in VS Code / Finder" actions are offered only then (URLs are fine anywhere).
 */
export function isLocalHostUrl(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]" || h === "0.0.0.0";
  } catch {
    return false;
  }
}

/** Where the daemon of this machine listens, from ~/.paseo/paseo.pid; null when it does not say. */
export function runningDaemonUrl(home = PASEO_HOME): string | null {
  try {
    const pid = JSON.parse(readFileSync(join(home, "paseo.pid"), "utf8")) as { listen?: string };
    if (typeof pid.listen === "string" && /^[\w.-]+:\d+$/.test(pid.listen)) return `ws://${pid.listen.replace(/^0\.0\.0\.0:/, "127.0.0.1:")}/ws`;
  } catch {
    // no pid file / not JSON
  }
  return null;
}
export const detectLocalDaemonUrl = (home = PASEO_HOME): string => runningDaemonUrl(home) ?? "ws://127.0.0.1:6767/ws";

/**
 * Turns user input into a WebSocket URL.
 * Accepts `host:port`, a bare port, `tcp://host:port`, `ws(s)://…`.
 * (ssh:// and pairing links are handled in step 8.)
 */
export function normalizeHostInput(input: string): string {
  const s = input.trim();
  if (/^\d+$/.test(s)) return `ws://127.0.0.1:${s}/ws`;
  if (/^wss?:\/\//.test(s)) return s.replace(/\/?$/, "").endsWith("/ws") ? s.replace(/\/$/, "") : `${s.replace(/\/$/, "")}/ws`;
  const hostPort = s.replace(/^tcp:\/\//, "");
  if (/^[\w.-]+:\d+$/.test(hostPort)) return `ws://${hostPort}/ws`;
  throw new Error(`Unrecognised host: ${input}`);
}

export function defaultHostsFile(): HostsFile {
  const page = pageDaemon();
  if (page) return { defaultHostId: "page", hosts: [{ id: "page", ...page }] };
  return { defaultHostId: "local", hosts: [{ id: "local", label: "local", url: detectLocalDaemonUrl() }] };
}

export function loadHosts(file = HOSTS_FILE): HostsFile {
  if (!existsSync(file)) return defaultHostsFile();
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<HostsFile>;
    const hosts = Array.isArray(parsed.hosts) ? parsed.hosts.filter((h) => h && h.id && h.url) : [];
    if (hosts.length === 0) return defaultHostsFile();
    const defaultHostId = hosts.some((h) => h.id === parsed.defaultHostId) ? parsed.defaultHostId! : hosts[0]!.id;
    return { defaultHostId, hosts };
  } catch {
    return defaultHostsFile();
  }
}

export function saveHosts(data: HostsFile, file = HOSTS_FILE): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
}
