import { createBrowserRenderer } from "@opentui/core/browser"
import { createBrowserTerminalSession } from "./host"
const TOUCH = matchMedia("(pointer: coarse)").matches || location.search.includes("touch"); (globalThis as any).__vaseoTouch = TOUCH
const t0 = performance.now(); const W = window as any; W.marks = {}
const mark = (n: string) => (W.marks[n] = Math.round(performance.now() - t0))
const errors: string[] = (W.errors = []); addEventListener("error", (e) => errors.push(String(e.error?.stack ?? e.message))); addEventListener("unhandledrejection", (e) => errors.push(String(e.reason?.stack ?? e.reason)))
async function run() {
  const surface = document.getElementById("term")!
  if (TOUCH) document.body.classList.add("touch")
  const s = await createBrowserTerminalSession({ surface, themeMode: "dark", fontFamily: "Menlo, monospace", fontSize: TOUCH ? 15 : 14, scrollback: 0, autoFocus: !TOUCH, theme: { background: "#1e1e2e", foreground: "#cdd6f4" }, ghosttyWasmUrl: "./ghostty-vt.wasm" })
  mark("terminal"); W.term = s.term; W.lat = []; let pressed = 0
  surface.addEventListener("keydown", () => (pressed = performance.now()), true); const w = s.host.write.bind(s.host); W.bytes = 0
  s.host.write = (d: string) => { W.bytes += d.length; w(d); if (pressed) { const p = pressed; pressed = 0; requestAnimationFrame(() => W.lat.push(performance.now() - p)) } }
  const base = new URL("./", location.href).href
  const renderer = await createBrowserRenderer(s.host as any, { wasm: "./opentui.wasm", useMouse: true, assets: { treeSitterWasm: base + "tree-sitter.wasm", treeSitterWorker: base + "parser.worker.js", treeSitterAssetBase: base } })
  mark("renderer"); W.renderer = renderer;
  const { start } = await import("./app-entry")
  const state = await start(renderer)
  if (TOUCH) { const { mountTouch } = await import("./touch"); const h = s.host as any, send = h.emitData.bind(h); const key = mountTouch(state, s.term, send); h.emitData = (d: string) => key(d) }
  mark("app"); requestAnimationFrame(() => requestAnimationFrame(() => mark("painted")))
}
const form = document.getElementById("login") as HTMLFormElement | null; const go = () => run().catch((e) => errors.push(String(e?.stack ?? e)))
if (!form) go(); else { const u = form.querySelector<HTMLInputElement>("#url")!, pw = form.querySelector<HTMLInputElement>("#pw")!; u.value = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`; form.onsubmit = (e) => { e.preventDefault(); W.login = { url: u.value.trim(), password: pw.value || undefined }; pw.value = ""; form.remove(); document.getElementById("root")!.hidden = false; go() } }
