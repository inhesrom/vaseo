import type { AppContextValue } from "../stores/context";
import { findTheme } from "../theme/themes";
import { redraw, type DrawnTerminal } from "./fast-draw";

export type ThemedTerminal = DrawnTerminal & { renderer?: { setTheme?(theme: { background: string; foreground: string; cursor: string }): void } };

/** Gives the page around the terminal (text box, bottom bar, dialogs) and what it draws under and over its cells the colours of the theme. */
export function mountThemeCss(state: AppContextValue, term: ThemedTerminal) {
  let last = "";
  const paint = () => {
    const { settings, customThemes } = state.settings.getState();
    const t = findTheme(settings.theme, customThemes);
    const css = JSON.stringify(t);
    if (css === last) return;
    last = css;
    for (const [name, value] of Object.entries(t)) if (typeof value === "string" && value.startsWith("#")) document.documentElement.style.setProperty(`--${name}`, value);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t.panel);
    term.renderer?.setTheme?.({ background: t.bg, foreground: t.text, cursor: t.text });
    redraw(term);
    document.documentElement.style.colorScheme = (t as { dark?: boolean }).dark === false ? "light" : "dark";
  };
  state.settings.subscribe(paint);
  paint();
}
