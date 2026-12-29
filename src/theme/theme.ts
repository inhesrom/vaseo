// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { createContext, useContext } from "react";

/** Semantic color tokens. Components never use raw colors. */
export interface Theme {
  name: string;
  bg: string;
  panel: string;
  element: string;
  /** Background of the user's messages. */
  raised: string;
  /** Solid surface for modals/toasts; stays opaque in transparent mode. */
  overlay: string;
  border: string;
  borderActive: string;
  text: string;
  muted: string;
  subtle: string;
  accent: string;
  selection: string;
  success: string;
  warning: string;
  error: string;
  info: string;
  /** Background of a split that does not have the focus. */
  dim: string;
  /** Terminal mode. */
  term: string;
  /** Reasoning ("Thought: …") text. */
  thought: string;
}

/** Default until the theme system lands (step 11). */
export const catppuccinMocha: Theme = {
  name: "catppuccin-mocha",
  bg: "#1e1e2e",
  panel: "#181825",
  element: "#313244",
  raised: "#262637",
  overlay: "#1e1e2e",
  border: "#45475a",
  borderActive: "#cba6f7",
  text: "#cdd6f4",
  muted: "#a6adc8",
  subtle: "#6c7086",
  accent: "#cba6f7",
  selection: "#313244",
  success: "#a6e3a1",
  warning: "#f9e2af",
  error: "#f38ba8",
  info: "#89b4fa",
  dim: "#1a1a28",
  term: "#f6b49c",
  thought: "#b9a98a",
};

/** Sentinel OpenTUI treats as "no background": the terminal's own (possibly translucent) background shows through. */
export const TRANSPARENT = "transparent";

/**
 * Transparent mode: the app's base surfaces (bg, panel) draw no color, so terminal
 * transparency/blur is preserved. Highlights (raised, element, selection) stay solid
 * because they carry meaning: selection, your messages, code panels.
 */
export function withTransparency(theme: Theme, transparent: boolean): Theme {
  return transparent ? { ...theme, bg: TRANSPARENT, panel: TRANSPARENT, dim: TRANSPARENT } : theme;
}

export const ThemeContext = createContext<Theme>(catppuccinMocha);
export const useTheme = () => useContext(ThemeContext);

const TOKENS = Object.keys(catppuccinMocha).filter((k) => k !== "name") as (keyof Theme)[];
/** A theme that came from another device: every token must be a colour, or it is refused. */
export function sanitizeTheme(raw: unknown): Theme | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== "object" || typeof r.name !== "string" || !r.name || r.name.length > 80) return null;
  const out: Record<string, string> = { name: r.name };
  for (const k of TOKENS) {
    const v = r[k];
    if (typeof v !== "string" || !/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) return null;
    out[k] = v;
  }
  return out as unknown as Theme;
}
