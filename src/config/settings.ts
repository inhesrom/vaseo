// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { TOUCH } from "../util/touch";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "#platform";
import { basename, dirname, join } from "node:path";
import { CONFIG_DIR, THEMES_DIR } from "./paths";
import { DEFAULT_THEME, THEMES } from "../theme/themes";
import type { Theme } from "../theme/theme";
import { mixHex } from "../theme/color";
import { log } from "../log";
import { GROUP_BY, type GroupBy } from "../ui/sidebar/model";

export const SETTINGS_FILE = join(CONFIG_DIR, "config.json");

export type SidebarSize = "narrow" | "normal" | "wide";

export interface Settings {
  theme: string;
  /** Keep the terminal's own (possibly translucent) background. */
  transparent: boolean;
  /** Static indicators instead of animations. */
  reduceMotion: boolean;
  /** A line above the status bar with the keys that work in the focused pane. */
  keyHints: boolean;
  /** Show thoughts in full instead of one line. */
  showThoughts: boolean;
  /** Open finished activity groups by default. */
  expandActivity: boolean;
  /** /clear also empties the conversation on screen; the daemon keeps the messages. */
  clearScreen: boolean;
  /** Archived agents are deleted for good after this many days; 0 keeps them. */
  archiveDays: number;
  /** Hosts (their server ids) where you agreed to that. Nothing is deleted on another one. */
  archiveCleanup: string[];
  sidebar: SidebarSize;
  /** What the sidebar groups workspaces by. */
  groupBy: GroupBy;
  /** Which side the Files / Changes / PR panel opens on. */
  panelSide: "left" | "right";
  /** Pixels, in the browser only; unset uses the default for the device. Not synced: screens differ. */
  textSize?: number;
  /** Executable on the Paseo host; unset uses its default shell. */
  terminalShell?: string;
  /** Defaults for the New agent form. */
  agentDefaults: { provider?: string; model?: string; modeId?: string };
  /** Command id → key list, overriding the defaults (e.g. { "palette.open": ["ctrl+space"] }). */
  keymap: Record<string, string[]>;
}

export const TEXT_SIZES = { min: 9, max: 24 } as const;
export const defaultTextSize = () => (TOUCH ? 15 : 14);
export const clampTextSize = (n: number) => Math.min(TEXT_SIZES.max, Math.max(TEXT_SIZES.min, Math.round(n)));

export const clampArchiveDays = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? Math.min(3650, Math.max(0, Math.ceil(n))) : 0);

export const DEFAULT_SETTINGS: Settings = {
  theme: DEFAULT_THEME,
  transparent: false,
  reduceMotion: false,
  keyHints: true,
  showThoughts: false,
  expandActivity: false,
  clearScreen: true,
  archiveDays: 7,
  archiveCleanup: [],
  sidebar: "normal",
  groupBy: "project",
  panelSide: "right",
  agentDefaults: {},
  keymap: {},
};

/** Merges a parsed file onto the defaults, dropping wrong-typed values field by field. */
export function sanitizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const bool = (k: keyof Settings) => (typeof r[k] === "boolean" ? (r[k] as boolean) : (DEFAULT_SETTINGS[k] as boolean));
  const keymap: Record<string, string[]> = {};
  if (r.keymap && typeof r.keymap === "object") {
    for (const [id, keys] of Object.entries(r.keymap as Record<string, unknown>)) {
      if (Array.isArray(keys) && keys.every((k) => typeof k === "string")) keymap[id] = keys as string[];
      else if (typeof keys === "string") keymap[id] = [keys];
    }
  }
  const ad = (r.agentDefaults && typeof r.agentDefaults === "object" ? r.agentDefaults : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  return {
    theme: typeof r.theme === "string" ? r.theme : DEFAULT_SETTINGS.theme,
    transparent: bool("transparent"),
    reduceMotion: bool("reduceMotion"),
    keyHints: bool("keyHints"),
    showThoughts: bool("showThoughts"),
    expandActivity: bool("expandActivity"),
    clearScreen: bool("clearScreen"),
    // A value that cannot be read keeps everything: the other way round loses conversations.
    archiveDays: r.archiveDays === undefined ? DEFAULT_SETTINGS.archiveDays : clampArchiveDays(r.archiveDays),
    archiveCleanup: Array.isArray(r.archiveCleanup) ? r.archiveCleanup.filter((x) => typeof x === "string") : [],
    sidebar: r.sidebar === "narrow" || r.sidebar === "wide" ? r.sidebar : "normal",
    groupBy: GROUP_BY.find((g) => g === r.groupBy) ?? DEFAULT_SETTINGS.groupBy,
    panelSide: r.panelSide === "left" ? "left" : "right",
    ...(typeof r.terminalShell === "string" && r.terminalShell.trim() && !r.terminalShell.includes("\0")
      ? { terminalShell: r.terminalShell.trim() } : {}),
    ...(typeof r.textSize === "number" && Number.isFinite(r.textSize) ? { textSize: clampTextSize(r.textSize) } : {}),
    agentDefaults: { provider: str(ad.provider), model: str(ad.model), modeId: str(ad.modeId) },
    keymap,
  };
}

export function loadSettings(file = SETTINGS_FILE): Settings {
  if (!existsSync(file)) return { ...DEFAULT_SETTINGS };
  try {
    return sanitizeSettings(JSON.parse(readFileSync(file, "utf8")));
  } catch (err) {
    log.warn({ err: String(err) }, "ignoring unreadable config.json");
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: Settings, file = SETTINGS_FILE): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file + ".tmp", JSON.stringify(s, null, 2) + "\n");
  renameSync(file + ".tmp", file);
}

/**
 * Custom themes: ~/.config/vaseo/themes/<name>.json. Any subset of Theme tokens,
 * merged over the theme named in "extends" (default: catppuccin-mocha).
 */
export function loadCustomThemes(dir = THEMES_DIR): Theme[] {
  if (!existsSync(dir)) return [];
  const out: Theme[] = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    try {
      const raw = JSON.parse(readFileSync(join(dir, f), "utf8")) as Partial<Theme> & { extends?: string };
      const base = THEMES.find((t) => t.name === raw.extends) ?? THEMES.find((t) => t.name === DEFAULT_THEME)!;
      const tokens = Object.fromEntries(Object.entries(raw).filter(([k, v]) => k in base && typeof v === "string"));
      if ((raw.bg || raw.panel) && !raw.dim) tokens.dim = mixHex((tokens.bg as string) ?? base.bg, (tokens.panel as string) ?? base.panel, 0.3) ?? base.dim;
      out.push({ ...base, ...tokens, name: raw.name || basename(f, ".json") } as Theme);
    } catch (err) {
      log.warn({ file: f, err: String(err) }, "skipping invalid theme");
    }
  }
  return out;
}
