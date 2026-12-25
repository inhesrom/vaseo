import { createBrowserRenderer } from "@opentui/core/browser"
import { createBrowserTerminalSession } from "./host"
const t0 = performance.now(); const W = window as any; W.marks = {}
const mark = (n: string) => (W.marks[n] = Math.round(performance.now() - t0))
const errors: string[] = (W.errors = []); addEventListener("error", (e) => errors.push(String(e.error?.stack ?? e.message))); addEventListener("unhandledrejection", (e) => errors.push(String(e.reason?.stack ?? e.reason)))
async function run() {
  const surface = document.getElementById("term")!
  const s = await createBrowserTerminalSession({ surface, themeMode: "dark", fontFamily: "Menlo, monospace", fontSize: innerWidth < 640 ? 12 : 14, scrollback: 0, autoFocus: true, theme: { background: "#1e1e2e", foreground: "#cdd6f4" }, ghosttyWasmUrl: "./ghostty-vt.wasm" })
  mark("terminal"); W.term = s.term; W.lat = []; let pressed = 0
  surface.addEventListener("keydown", () => (pressed = performance.now()), true); const w = s.host.write.bind(s.host); W.bytes = 0
  s.host.write = (d: string) => { W.bytes += d.length; w(d); if (pressed) { const p = pressed; pressed = 0; requestAnimationFrame(() => W.lat.push(performance.now() - p)) } }
  const base = new URL("./", location.href).href
  const renderer = await createBrowserRenderer(s.host as any, { wasm: "./opentui.wasm", useMouse: true, assets: { treeSitterWasm: base + "tree-sitter.wasm", treeSitterWorker: base + "parser.worker.js", treeSitterAssetBase: base } })
  mark("renderer"); W.renderer = renderer; bar(s.host)
  const { start } = await import("./app-entry")
  await start(renderer); mark("app"); requestAnimationFrame(() => requestAnimationFrame(() => mark("painted")))
}
function bar(host: any) {
  const el = document.getElementById("bar")!, root = document.getElementById("root")!; let ctrl = false; const send = host.emitData.bind(host)
  host.emitData = (d: string) => { if (ctrl && d.length === 1) { d = String.fromCharCode(d.toUpperCase().charCodeAt(0) & 31); ctrl = false; el.querySelector(".on")?.classList.remove("on") } send(d) }
  for (const [n, d] of [["Esc", "\x1b"], ["Ctrl", ""], ["Spc", " "], ["Tab", "\t"], ["↑", "\x1b[A"], ["↓", "\x1b[B"], ["⏎", "\r"], ["⌨", "kb"]]) { const b = document.createElement("button"); b.textContent = n!; b.type = "button"
    for (const t of ["pointerdown", "mousedown"]) b.addEventListener(t, (e) => e.preventDefault())
    b.addEventListener("click", () => { if (n === "Ctrl") { ctrl = !ctrl; b.classList.toggle("on", ctrl) } else if (d === "kb") W.term.focus(); else host.emitData(d) }); el.append(b) }
  const vv = visualViewport; const fit = () => { root.style.height = vv!.height + "px"; root.style.top = vv!.offsetTop + "px" }; vv?.addEventListener("resize", fit); vv?.addEventListener("scroll", fit)
}
const form = document.getElementById("login") as HTMLFormElement | null; const go = () => run().catch((e) => errors.push(String(e?.stack ?? e)))
if (!form) go(); else { const u = form.querySelector<HTMLInputElement>("#url")!, pw = form.querySelector<HTMLInputElement>("#pw")!; u.value = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`; form.onsubmit = (e) => { e.preventDefault(); W.login = { url: u.value.trim(), password: pw.value || undefined }; pw.value = ""; form.remove(); document.getElementById("root")!.hidden = false; go() } }
