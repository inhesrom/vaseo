/**
 * The web client's entry point. OpenTUI picks its renderer when it is first imported, so the
 * WebAssembly build is installed here before the app (./app) is loaded.
 */
import { createBrowserRenderer, type BrowserTerminalHost } from "@opentui/core/browser";
import { drawFast, type DrawnTerminal } from "./fast-draw";
import { createBrowserTerminalSession } from "./terminal-host";

const touch = matchMedia("(pointer: coarse)").matches || new URLSearchParams(location.search).has("touch");
(globalThis as { __vaseoTouch?: boolean }).__vaseoTouch = touch;
const base = new URL("./", location.href).href;

function fail(error: unknown) {
  const el = document.getElementById("problem")!;
  el.hidden = false;
  el.textContent = `vaseo could not start. ${error instanceof Error ? error.message : String(error)}`;
}

async function run() {
  document.body.classList.toggle("touch", touch);
  const session = await createBrowserTerminalSession({
    surface: document.getElementById("term")!,
    themeMode: "dark",
    theme: { background: "#1e1e2e", foreground: "#cdd6f4" }, // until ./theme-css knows the setting
    fontFamily: '"JetBrains Mono", "SF Mono", Menlo, Consolas, monospace',
    fontSize: touch ? 15 : 14, // the setting is applied by ./text-size
    scrollback: 0,
    autoFocus: !touch,
    ghosttyWasmUrl: `${base}ghostty-vt.wasm`,
  });
  drawFast(session.term as unknown as DrawnTerminal);
  const renderer = await createBrowserRenderer(session.host as unknown as BrowserTerminalHost, {
    wasm: `${base}opentui.wasm`,
    useMouse: true,
    assets: { treeSitterWasm: `${base}tree-sitter.wasm`, treeSitterWorker: `${base}parser.worker.js`, treeSitterAssetBase: base },
  });
  const { start } = await import("./app");
  await start(renderer, session);
  document.body.classList.add("ready");
}

run().catch(fail);
