/** Which host is the machine vaseo runs on, and what a host needs before it can be used. */
import { IS_WEB, paseoSetup } from "#platform";
import { detectLocalDaemonUrl, isLocalHostUrl, type HostConfig } from "../../config/hosts";
import type { AppContextValue } from "../../stores/context";
import type { HostState } from "../../stores/session";

export interface ThisMachine {
  id: string;
  label: string;
  /** Where its daemon listens, or would. */
  url: string;
  /** The host saved for it. Without one it is offered all the same, and saved once it is set up. */
  saved: HostConfig | null;
}

const USUAL_PORT = "6767";
const port = (url: string) => new URL(url).port;
/** Two ways to write one address: localhost and 127.0.0.1. */
export const sameAddress = (a: string, b: string) => a === b || (isLocalHostUrl(a) && isLocalHostUrl(b) && port(a) === port(b));

/**
 * Null in a browser, which runs on no host. A local address with another port is most likely a tunnel to
 * another machine. The host vaseo made for this one is known by its id, while it has the usual address:
 * the daemon may listen elsewhere by now.
 */
export function thisMachine(hosts: HostConfig[]): ThisMachine | null {
  if (!paseoSetup) return null;
  const url = detectLocalDaemonUrl(paseoSetup.paseoHome());
  const made = (h: HostConfig) => /^(local|this-machine(-\d+)?)$/.test(h.id) && isLocalHostUrl(h.url) && port(h.url) === USUAL_PORT;
  const saved = hosts.find((h) => h.url === url) ?? hosts.find((h) => sameAddress(h.url, url)) ?? hosts.find(made) ?? null;
  if (saved) return { id: saved.id, label: saved.label, url, saved };
  // Never "local": the host with that id keeps the synced settings, and this must not take that over.
  let id = "this-machine";
  for (let n = 2; hosts.some((h) => h.id === id); n++) id = `this-machine-${n}`;
  // An address that works from other devices is synced to them, and "local" would be wrong there.
  const label = !isLocalHostUrl(url) ? paseoSetup.machineName() : hosts.some((h) => h.label === "local") ? "this machine" : "local";
  return { id, label, url, saved: null };
}

export const savedHosts = ({ hosts, hostOrder }: ReturnType<AppContextValue["store"]["getState"]>): HostConfig[] => hostOrder.flatMap((id) => hosts[id]?.config ?? []);

/** What vaseo can do about a host that is not connected. The web client has a password form of its own. */
export type HostNeed = "setUp" | "password" | null;
export function hostNeed(host: Pick<HostState, "config" | "connection">, here: ThisMachine | null): HostNeed {
  // While it is still being tried nobody knows yet.
  if (host.connection.status !== "disconnected") return null;
  if (/password/i.test(host.connection.error ?? "")) return IS_WEB ? null : "password";
  return here?.id === host.config.id ? "setUp" : null;
}
