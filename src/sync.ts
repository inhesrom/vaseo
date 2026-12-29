/**
 * Settings that follow you between devices. One host keeps a small file; each setting carries the
 * time it last changed, and the newest wins. Passwords, tabs and splits are never in it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "#platform";
import { dirname, join } from "node:path";
import { CONFIG_DIR } from "./config/paths";
import { DEFAULT_SETTINGS, sanitizeSettings, type Settings } from "./config/settings";
import { log } from "./log";
import type { AppContextValue } from "./stores/context";
import { sanitizeTheme, type Theme } from "./theme/theme";

export interface Entry {
  /** Absent when the thing was removed. */
  v?: unknown;
  /** epoch ms of the change */
  at: number;
}
export type SyncDoc = Record<string, Entry>;

/** Settings that make sense everywhere. The shell is a program on one machine, so it stays there. */
const SHARED = ["theme", "transparent", "reduceMotion", "keyHints", "showThoughts", "expandActivity", "clearScreen", "archiveDays", "archiveCleanup", "sidebar", "groupBy", "panelSide", "agentDefaults", "keymap"] as const satisfies (keyof Settings)[];
const STATE_FILE = join(CONFIG_DIR, "sync-state.json");
const EVERY_MS = 30_000;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A host address that means the same thing from another device. */
export const travels = (url: string) => {
  try {
    const { hostname } = new URL(url);
    return !["localhost", "127.0.0.1", "[::1]", "::1", "0.0.0.0"].includes(hostname);
  } catch {
    return false;
  }
};

export function parseDoc(text: string): SyncDoc {
  try {
    const raw = JSON.parse(text) as { version?: number; values?: Record<string, Entry> };
    return Object.fromEntries(Object.entries(raw.values ?? {}).filter(([k, e]) => k !== "__proto__" && e && typeof e.at === "number" && Number.isFinite(e.at)));
  } catch {
    return {};
  }
}
export const writeDoc = (doc: SyncDoc) => JSON.stringify({ version: 1, values: Object.fromEntries(Object.entries(doc).sort(([a], [b]) => a.localeCompare(b))) }, null, 2) + "\n";

/** Newest change of each value wins. Equal times keep `a`, so two devices settle on the same answer. */
export function merge(a: SyncDoc, b: SyncDoc): SyncDoc {
  const out = { ...a };
  for (const [k, e] of Object.entries(b)) if (!out[k] || e.at > out[k].at) out[k] = e;
  return out;
}

/** What this device has now, as a document; values that did not change keep their time. */
export function snapshot(known: SyncDoc, now: Record<string, unknown>, at: number): SyncDoc {
  const out: SyncDoc = { ...known };
  for (const [k, v] of Object.entries(now)) if (!known[k] || !same(known[k].v, v)) out[k] = { v, at };
  // Something this device used to have and no longer does was removed here.
  for (const k of Object.keys(known)) if (!(k in now) && known[k]!.v !== undefined && (k.startsWith("host:") || k.startsWith("themes:"))) out[k] = { at };
  return out;
}

/** The file on the host that keeps it. */
export interface SyncFile {
  read(): Promise<{ text: string; modifiedAt: string; revision?: string } | null>;
  /** False when someone else wrote it first. */
  write(text: string, over: { modifiedAt: string; revision?: string } | null): Promise<boolean>;
}

export function startSync({ settings, runtimes, store }: AppContextValue): () => void {
  let known: SyncDoc = existsSync(STATE_FILE) ? parseDoc(readFileSync(STATE_FILE, "utf8")) : {};
  const firstRun = Object.keys(known).length === 0;
  let applying = false;
  let busy = false;
  let again = false;
  let soon: ReturnType<typeof setTimeout> | null = null;

  const current = (): Record<string, unknown> => {
    const { settings: s, customThemes } = settings.getState();
    return {
      ...Object.fromEntries(SHARED.map((k) => [k, s[k]])),
      ...Object.fromEntries(runtimes.hosts().filter((h) => h.id !== "page" && travels(h.url)).map((h) => [`host:${h.url}`, { label: h.label }])),
      ...Object.fromEntries(customThemes.map((t) => [`themes:${t.name}`, t])),
    };
  };
  const remember = (doc: SyncDoc) => {
    known = doc;
    try {
      mkdirSync(dirname(STATE_FILE), { recursive: true });
      writeFileSync(STATE_FILE, writeDoc(doc));
    } catch (err) {
      log.warn({ err: String(err) }, "could not save sync state");
    }
  };
  // A new device starts with defaults, and an updated one with those of new settings. Neither must win
  // over what you chose elsewhere.
  const start = current();
  if (firstRun) known = snapshot({}, start, 0);
  for (const k of SHARED) {
    if (!firstRun && known[k]) continue;
    known[k] = { v: start[k], at: same(start[k], DEFAULT_SETTINGS[k]) ? 0 : Date.now() };
  }

  const apply = (doc: SyncDoc) => {
    applying = true;
    try {
      const { settings: s, customThemes } = settings.getState();
      const merged = sanitizeSettings({ ...s, ...Object.fromEntries(SHARED.flatMap((k) => (doc[k]?.v !== undefined ? [[k, doc[k]!.v]] : []))) });
      if (!same(merged, s)) settings.actions.update(merged);
      const themes = new Map(customThemes.map((t) => [t.name, t]));
      for (const [k, e] of Object.entries(doc)) {
        if (!k.startsWith("themes:")) continue;
        const theme = e.v === undefined ? null : sanitizeTheme(e.v);
        if (theme) themes.set(theme.name, theme);
        else themes.delete(k.slice(7));
      }
      const list = [...themes.values()];
      if (!same(list, customThemes)) settings.actions.setCustomThemes(list);
      // Removals last: a host with a new address is one gone and one added, and the last host cannot go.
      const hosts = Object.entries(doc).filter(([k]) => k.startsWith("host:")).sort(([, a], [, b]) => Number(a.v === undefined) - Number(b.v === undefined));
      for (const [k, e] of hosts) {
        const url = k.slice(5);
        if (!travels(url) || !/^wss?:\/\//.test(url)) continue;
        const have = runtimes.hosts().find((h) => h.url === url);
        const label = (e.v as { label?: unknown } | undefined)?.label;
        if (e.v === undefined) {
          if (have && have.id !== "page" && runtimes.hosts().length > 1) void runtimes.removeHost(have.id);
        } else if (!have) runtimes.addHost({ id: `synced-${url.replace(/[^a-z0-9]+/gi, "-")}`, label: typeof label === "string" ? label : new URL(url).hostname, url });
        else if (typeof label === "string" && have.label !== label) runtimes.renameHost(have.id, label);
      }
    } finally {
      applying = false;
    }
  };

  const run = async () => {
    const file = runtimes.syncFile();
    if (!file) return;
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    try {
      for (let tries = 0; tries < 4; tries++) {
        const found = await file.read();
        // After the wait, or a host changed meanwhile would come back.
        const mine = snapshot(known, current(), Date.now());
        const theirs = found ? parseDoc(found.text) : {};
        const both = merge(theirs, mine);
        apply(both);
        remember(both);
        if (same(both, theirs) || (await file.write(writeDoc(both), found))) break;
      }
    } catch (err) {
      log.warn({ err: String(err) }, "settings were not synced"); // offline: the local copy stays, and it is tried again
    } finally {
      busy = false;
      if (again) {
        again = false;
        void run();
      }
    }
  };
  const changed = () => {
    if (applying) return;
    if (soon) clearTimeout(soon);
    soon = setTimeout(() => void run(), 1500);
  };
  const offSettings = settings.subscribe(changed);
  let connected = "";
  const offStore = store.subscribe((s) => {
    const id = runtimes.syncHostId();
    const now = id && s.hosts[id]?.connection.status === "connected" ? id : "";
    if (now !== connected) {
      connected = now;
      if (now) void run();
    }
  });
  const offHosts = runtimes.onHostsChanged(changed);
  const timer = setInterval(() => void (connected && run()), EVERY_MS);
  return () => {
    offSettings();
    offStore();
    offHosts();
    clearInterval(timer);
    if (soon) clearTimeout(soon);
  };
}

export type { Theme };
