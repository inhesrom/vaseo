import type { AppContextValue } from "../stores/context";
import { defaultTextSize } from "../config/settings";
import { setCompactCols } from "../util/touch";

export interface SizedTerminal {
  options: { fontSize?: number };
  renderer?: { getMetrics(): { width: number } };
}

/** Applies the text size setting while the app runs. */
export function mountTextSize(state: AppContextValue, term: SizedTerminal, fit: () => void) {
  const usual = term.renderer?.getMetrics().width ?? 0;
  let shown = defaultTextSize();
  const apply = () => {
    const size = state.settings.getState().settings.textSize ?? defaultTextSize();
    if (size === shown) return;
    shown = size;
    term.options.fontSize = size;
    setCompactCols(usual, term.renderer?.getMetrics().width ?? usual);
    fit();
    // ghostty-web ignores a second size change right after the first.
    setTimeout(fit, 150);
  };
  state.settings.subscribe(apply);
  apply();
}
