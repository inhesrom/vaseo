import type { CliRenderer } from "@opentui/core";
import { createRoot } from "@opentui/react";
import { AppRoot, createAppState } from "../app-root";
import { startArchiveCleanup } from "../archive-cleanup";
import { startSync } from "../sync";
import { persistUiState } from "../stores/persist";
import { TOUCH } from "../util/touch";
import { mountImageLayer } from "./image-layer";
import { mountCopySheet } from "./copy-sheet";
import { mountSignIn } from "./sign-in";
import { mountThemeCss, type ThemedTerminal } from "./theme-css";
import type { BrowserTerminalSession } from "./terminal-host";
import { mountTextSize, type SizedTerminal } from "./text-size";
import { mountTouch } from "./touch";

export async function start(renderer: CliRenderer, session: BrowserTerminalSession) {
  const demo = new URLSearchParams(location.search).has("demo");
  const state = demo ? (await import("./demo")).demo() : createAppState({ persist: true });
  if (!demo) {
    const stop = persistUiState(state.ui);
    addEventListener("pagehide", stop);
    state.runtimes.start();
    startSync(state);
    startArchiveCleanup(state);
  }
  createRoot(renderer).render(<AppRoot state={state} onQuit={() => state.ui.actions.toast("Close the browser tab to quit", "info")} />);
  mountImageLayer(renderer, document.getElementById("term")!, session.term);
  mountTextSize(state, session.term as unknown as SizedTerminal, () => session.host.fit());
  if (TOUCH) {
    const host = session.host as unknown as { emitData: (data: string) => void };
    const emit = host.emitData.bind(host);
    host.emitData = mountTouch(state, session.term, emit, () => session.host.fit());
  }
  mountThemeCss(state, session.term as unknown as ThemedTerminal);
  mountCopySheet(state);
  mountSignIn(state, () => session.term.focus());
  // For the browser checks in scripts/check-web.mjs.
  Object.assign(window, { vaseo: { state, term: session.term } });
}
