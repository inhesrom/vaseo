// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { KeyEvent } from "@opentui/core";
import { useRenderer } from "@opentui/react";
import { grepFiles, type CommandCtx } from "./keyboard/commands";
import { jumpToLine } from "./keyboard/cursor";
import { focusedMotions } from "./keyboard/motions";
import { IS_WEB } from "#platform";
import { useEffect, useLayoutEffect, useMemo } from "react";
import { useStore } from "zustand";
import type { HostConfig, HostsFile } from "./config/hosts";
import { DEFAULT_SETTINGS, loadCustomThemes, loadSettings, type Settings } from "./config/settings";
import { dispatchGlobal, installDispatcher, refreshKeymap } from "./keyboard/dispatch";
import { RuntimeManager } from "./paseo/runtime-manager";
import { AppContext, type AppContextValue } from "./stores/context";
import { loadUiState } from "./stores/persist";
import { createSessionStore } from "./stores/session";
import { createSettingsStore } from "./stores/settings";
import { createUiStore } from "./stores/ui";
import { ThemeContext, withTransparency } from "./theme/theme";
import { findTheme } from "./theme/themes";
import { App } from "./ui/App";
import { composerHandle } from "./ui/agent/composer-handle";
import { setMotionFrozen } from "./ui/motion/clock";
import { copyForUser, isPasteKey, readClipboard } from "./util/clipboard";
import { readClipboardImage } from "./util/clipboard-image";
import { watchSelection } from "./ui/clipboard-selection";

export interface AppStateOptions {
  /** Persist settings/state/hosts to ~/.config/vaseo (off for tests and scripts). */
  persist?: boolean;
  hostsFile?: HostsFile;
  extraHost?: HostConfig;
  settings?: Partial<Settings>;
}

/** Creates every store and the host runtimes (not started). */
export function createAppState(opts: AppStateOptions = {}): AppContextValue {
  const persist = opts.persist ?? false;
  const base = persist ? loadSettings() : DEFAULT_SETTINGS;
  const settings = createSettingsStore({ ...base, ...opts.settings }, persist ? loadCustomThemes() : [], { persist });
  const store = createSessionStore();
  const ui = createUiStore(persist ? loadUiState() : {});
  // The UI store follows the active host, so it knows which workspace is on screen.
  store.subscribe((s) => ui.actions.setViewHost(s.activeHostId));
  const runtimes = new RuntimeManager(store, { hostsFile: opts.hostsFile, extraHost: opts.extraHost, persist });
  return { store, ui, runtimes, settings };
}

/** Theme + transparency + motion from settings, the key dispatcher, and the app. */
export function AppRoot({ state, onQuit }: { state: AppContextValue; onQuit?: () => void }) {
  const renderer = useRenderer();
  const s = useStore(state.settings, (x) => x.settings);
  const custom = useStore(state.settings, (x) => x.customThemes);
  const theme = useMemo(() => withTransparency(findTheme(s.theme, custom), s.transparent && !IS_WEB), [s.theme, s.transparent, custom]);

  useEffect(() => {
    renderer.setBackgroundColor(s.transparent && !IS_WEB ? "transparent" : theme.bg);
  }, [theme, s.transparent]);
  useEffect(() => setMotionFrozen(s.reduceMotion), [s.reduceMotion]);
  useEffect(() => {
    const copied = (message: string) => state.ui.actions.toast(message, "info", 1400);
    const ctx: CommandCtx = {
      ...state,
      quit: onQuit ?? (() => renderer.destroy()),
      renderer,
      copy: (text) =>
        void copyForUser(text, (t) => renderer.copyToClipboardOSC52(t)).then((ok) =>
          ok ? copied(`Copied ${text.split("\n").length} line${text.includes("\n") ? "s" : ""}`) : state.ui.actions.toast("Could not copy here", "error"),
        ),
      press: (name) => {
        renderer.keyInput.emit("keypress", new KeyEvent({ name, ctrl: false, meta: false, shift: false, option: false, sequence: "", number: false, raw: "", eventType: "press", source: "raw" }));
      },
      grep: (text) => void grepFiles(ctx, text),
      goToLine: (line) => jumpToLine(focusedMotions(state.ui.getState()), line - 1),
    };
    installDispatcher(ctx);
  }, []);
  // Global keys live here, not in App: `useLayoutEffect` runs before the children's
  // `useEffect`, so the dispatcher sees a key before the focused view does. Otherwise a
  // view (e.g. the sidebar opening a workspace) could change focus first, and the same
  // key would then run a command meant for the new focus.
  useLayoutEffect(() => {
    const quit = onQuit ?? (() => renderer.destroy());
    const onKey = (k: import("@opentui/core").KeyEvent) => {
      if (k.ctrl && k.name === "c") {
        if (state.ui.getState().modal) return state.ui.actions.closeModal();
        if (state.ui.getState().focus === "terminal") return;
        if (composerHandle.hasText()) return composerHandle.clear();
        return quit();
      }
      // Some terminals forward ⌘V / Ctrl+V as a key instead of pasting (and macOS sends ⌘ as
      // "super"). Paste it ourselves, into the composer when that is where you are typing.
      if (isPasteKey(k) && state.ui.getState().focus === "composer" && !state.ui.getState().modal) {
        k.preventDefault();
        void (async () => {
          // A screenshot pastes as an attachment; text goes in at the cursor.
          const image = await readClipboardImage();
          if (image && composerHandle.attachImage(image)) {
            state.ui.actions.toast("Screenshot attached", "success", 2000);
            return;
          }
          const text = await readClipboard();
          if (text) composerHandle.insert(text);
          else state.ui.actions.toast("The clipboard is empty or not readable here", "info", 2000);
        })();
        return;
      }
      if (dispatchGlobal(k)) k.preventDefault();
    };
    renderer.keyInput.on("keypress", onKey);
    return () => {
      renderer.keyInput.off("keypress", onKey);
    };
  }, [renderer]);
  useEffect(() => refreshKeymap(), [s.keymap]);

  // Selecting text with the mouse copies it, the way a terminal emulator does. The native
  // clipboard covers Terminal.app; OSC 52 covers SSH sessions.
  useEffect(
    () =>
      watchSelection(
        renderer as unknown as Parameters<typeof watchSelection>[0],
        (text) => copyForUser(text, (t) => renderer.copyToClipboardOSC52(t)),
        (message) => state.ui.actions.toast(message, "info", 1400),
      ),
    [renderer],
  );

  return (
    <ThemeContext.Provider value={theme}>
      <AppContext.Provider value={state}>
        <App />
      </AppContext.Provider>
    </ThemeContext.Provider>
  );
}
