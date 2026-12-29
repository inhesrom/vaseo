/**
 * What the Import session dialog lists: conversations a provider keeps on the host (started in its own
 * command line, say) that are not agents in Paseo yet. Pure data; the dialog does the asking.
 */
import type { RecentSession } from "../../paseo/host-runtime";
import { cellsOf } from "../text";

export const ALL = "";

/**
 * How many are asked for per provider. The daemon ranks everything anew on each request, so "Load more"
 * asks for a longer list rather than the next part of one that may have moved. 200 is the most it gives.
 */
const LIMITS = [15, 45, 90, 200];
export const FIRST_LIMIT = LIMITS[0]!;
export const nextLimit = (limit: number) => LIMITS.find((n) => n > limit) ?? limit;

/** One provider's sessions. */
export interface Listing {
  entries: RecentSession[];
  /** How many were left out because they are agents already. */
  imported: number;
  error: string | null;
  loading: boolean;
  /** The limit `entries` was asked with. */
  limit: number;
}
export type Listings = Record<string, Listing>;

export interface ImportProvider {
  provider: string;
  label: string;
}

/** Every provider that is turned on, also one that is not ready: listing it says what is wrong. */
export function importProviders(snapshot: unknown): ImportProvider[] {
  const entries = (snapshot as { entries?: { provider: string; label?: string; enabled?: boolean }[] } | null)?.entries ?? [];
  return entries.filter((e) => e.enabled !== false).map((e) => ({ provider: e.provider, label: e.label ?? e.provider }));
}

export const sessionKey = (s: Pick<RecentSession, "providerId" | "providerHandleId">) => `${s.providerId}\n${s.providerHandleId}`;

/** The sessions of these providers together, latest first. */
export function mergeSessions(listings: Listings, providers: ImportProvider[]): RecentSession[] {
  const found = new Map<string, RecentSession>();
  for (const { provider } of providers) for (const s of listings[provider]?.entries ?? []) if (!found.has(sessionKey(s))) found.set(sessionKey(s), s);
  return [...found.values()].sort((a, b) => (Date.parse(b.lastActivityAt) || 0) - (Date.parse(a.lastActivityAt) || 0));
}

/** A provider that filled its list may have more; a short list is all there is. */
export const hasMore = (listings: Listings, providers: ImportProvider[]) =>
  providers.some(({ provider }) => {
    const l = listings[provider];
    return !!l && nextLimit(l.limit) !== l.limit && l.entries.length >= l.limit;
  });

export const sessionTitle = (s: RecentSession) => s.title?.trim() || s.firstPromptPreview?.trim() || "Untitled session";
export const sessionPreview = (s: RecentSession) => s.lastPromptPreview?.trim() || s.firstPromptPreview?.trim() || "No prompt preview";

/** Why the list is empty, once everything has answered. Null when there is a list, or errors that say it. */
export function emptyReason(listings: Listings, providers: ImportProvider[], filter: string, query: string): string | null {
  if (!providers.length) return "No agent is turned on that sessions could come from.";
  const shown = providers.filter((p) => !filter || p.provider === filter);
  const lists = shown.map((p) => listings[p.provider]);
  if (lists.some((l) => !l || l.loading || l.entries.length) || lists.every((l) => l!.error !== null)) return null;
  if (query) return "No sessions match your search.";
  if (lists.some((l) => l!.imported > 0)) return "All recent sessions are already imported.";
  return filter ? `No ${shown[0]?.label ?? filter} sessions found.` : "No recent sessions to import.";
}

const isWindows = (path: string) => /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\");
/** Paths that are the same folder get the same text. Links are not followed: only the host can. */
function samePathKey(path: string): string {
  const windows = isWindows(path);
  const cut = (windows ? path.replace(/\\/g, "/") : path).replace(/(.)\/+$/, "$1");
  return windows ? cut.toLowerCase() : cut;
}

/** A folder by its project, and where it is in there; its whole path when no project has it. */
export function folderLabel(cwd: string, projects: { name: string; root: string }[]): string {
  const key = samePathKey(cwd);
  const inside = projects
    .map((p) => ({ name: p.name, root: samePathKey(p.root) }))
    .filter((p) => p.root && (key === p.root || key.startsWith(p.root.endsWith("/") ? p.root : `${p.root}/`)))
    .sort((a, b) => b.root.length - a.root.length)[0];
  if (!inside) return cwd;
  const rest = cwd.slice(inside.root.length).replace(/^[\\/]+|[\\/]+$/g, "");
  return rest ? `${inside.name} · ${rest}` : inside.name;
}

/**
 * Where an import goes: the open workspace when the session ran in its folder, else a workspace of its own
 * folder, which the daemon finds or makes. The daemon refuses a workspace whose folder is another one.
 */
export function importTarget(cwd: string, at: { workspaceId?: string; cwd?: string; /** The list was asked for this folder only, so the host matched it. */ scoped: boolean; newWorkspace?: boolean }): { workspaceId?: string; newWorkspace?: true } {
  if (at.newWorkspace) return { newWorkspace: true };
  if (!at.workspaceId || !at.cwd) return {};
  return at.scoped || samePathKey(cwd) === samePathKey(at.cwd) ? { workspaceId: at.workspaceId } : {};
}

/** Text in at most `max` lines of `width` cells, broken at spaces, with "…" where it was cut. */
export function wrapLines(text: string, width: number, max: number): string[] {
  const cells = (s: string) => [...s].reduce((n, ch) => n + cellsOf(ch), 0);
  const fit = (s: string, room: number) => {
    let out = "";
    for (const ch of s) {
      if (cells(out) + cellsOf(ch) > room) break;
      out += ch;
    }
    return out;
  };
  if (width < 2 || max < 1) return [];
  const lines: string[] = [];
  // No more than can be shown, however long the prompt was.
  let rest = text.slice(0, width * max * 4).replace(/\s+/g, " ").trim();
  while (rest && lines.length < max) {
    if (cells(rest) <= width) return [...lines, rest];
    if (lines.length === max - 1) return [...lines, `${fit(rest, width - 1).trimEnd()}…`];
    const whole = fit(rest, width);
    const space = rest[whole.length] === " " ? whole.length : whole.lastIndexOf(" ");
    const line = space > 0 ? rest.slice(0, space) : whole;
    lines.push(line);
    rest = rest.slice(line.length).trimStart();
  }
  return lines;
}

/** First item to draw so that the one at `cursor` is on screen, moving as little as possible. */
export function firstVisible(heights: number[], cursor: number, view: number, before: number): number {
  const sum = (from: number, to: number) => heights.slice(from, to + 1).reduce((a, b) => a + b, 0);
  let first = Math.max(0, Math.min(before, cursor));
  while (first < cursor && sum(first, cursor) > view) first++;
  // Nothing is left empty at the end while there is more above.
  while (first > 0 && sum(first - 1, heights.length - 1) <= view) first--;
  return first;
}
