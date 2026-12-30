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

const port = (url: string) => new URL(url).port;

/**
 * Null in a browser, which runs on no host. A local address with another port is most likely a tunnel to
 * another machine, unless vaseo made the host for this one.
 */
export function thisMachine(hosts: HostConfig[]): ThisMachine | null {
  if (!paseoSetup) return null;
  const url = detectLocalDaemonUrl(paseoSetup.paseoHome());
  const local = hosts.filter((h) => isLocalHostUrl(h.url));
  const saved = hosts.find((h) => h.url === url) ?? local.find((h) => port(h.url) === port(url)) ?? local.find((h) => /^(local|this-machine(-\d+)?)$/.test(h.id)) ?? null;
  if (saved) return { id: saved.id, label: saved.label, url, saved };
  // Never "local": the host with that id keeps the synced settings, and this must not take that over.
  let id = "this-machine";
  for (let n = 2; hosts.some((h) => h.id === id); n++) id = `this-machine-${n}`;
  return { id, label: hosts.some((h) => h.label === "local") ? "this machine" : "local", url, saved: null };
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
