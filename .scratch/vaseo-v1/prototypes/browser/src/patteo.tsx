import { createRoot } from "@opentui/react"
import { AppRoot } from "../../patteo/src/app-root"
import { HOST, demoState, seed, seedPanel } from "../../patteo/scripts/demo-data"
import { emptyTimeline, hydrateTimeline } from "../../patteo/src/paseo/timeline"
import { timelineKey } from "../../patteo/src/stores/session"
export async function start(renderer: any) {
  const state = demoState({ theme: "catppuccin-mocha", transparent: false }); seed(state, { workspace: "w-checkout", agent: "a-checkout" }); seedPanel(state); state.ui.actions.setFocus("composer")
  let feed: any; const base = (state.runtimes as any).get()
  ;(state.runtimes as any).get = () => ({ ...base, send: (i: string, t: string) => base.send(i, t), attachShell: async (_w: any, _c: any, _s: any, on: any) => { const enc = new TextEncoder(); feed = (s: string) => on({ type: "output", data: enc.encode(s) }); setTimeout(() => feed("\x1b[1;34mvim-keys\x1b[0m \x1b[32m❯\x1b[0m "), 50); return { resize() {}, write: (t: string) => feed(t === "\r" ? "\r\n❯ " : t) } } })
  const key = timelineKey(HOST, "a-checkout"); const it = (seq: number, item: any) => ({ seqStart: seq, seqEnd: seq, timestamp: new Date().toISOString(), item })
  const put = (entries: any[]) => state.store.actions.updateTimeline(key, () => hydrateTimeline(emptyTimeline(), { epoch: "E", endCursor: { epoch: "E", seq: entries.length }, entries } as any))
  const MD = "Here is **what changed**:\n\n- first `item` with code\n- second item\n  - nested one\n\n| key | does |\n|---|---|\n| `gt` | next tab |\n| `3gt` | third tab |\n\n```ts\nconst mode = \"normal\";\nexport function go(n: number) { return n + 1 }\n```\n\nDone.\n\n"
  ;(window as any).demo = { state, open: (n: string) => state.ui.actions.openPanel(n as any), diff: () => { state.ui.actions.openPanel("changes"); state.ui.actions.setDiffPath("src/checkout/card-field.tsx"); state.ui.actions.setFocus("main") },
    async stream() { const full = MD.repeat(4); for (let i = 1; i <= full.length; i += 12) { put([it(1, { type: "user_message", text: "Stream a list" }), it(2, { type: "assistant_message", text: full.slice(0, i) })]); await new Promise((r) => setTimeout(r, 8)) } },
    long(n: number) { put(Array.from({ length: n }, (_, i) => it(i + 1, i % 2 ? { type: "assistant_message", text: MD } : { type: "user_message", text: `Question ${i / 2}` }))) },
    flood(lines: number) { let s = ""; for (let i = 0; i < lines; i++) s += `\x1b[3${i % 8}m${String(i).padStart(6)} building module ${"x".repeat(i % 40)}\x1b[0m\r\n`; const t = performance.now(); feed(s); return performance.now() - t }, feed: (s: string) => feed(s) }
  let seq = 1000; const say = (item: any) => state.store.actions.updateTimeline(key, (t: any) => { const n = hydrateTimeline(emptyTimeline(), { epoch: "E", endCursor: { epoch: "E", seq: ++seq }, entries: [it(seq, item)] } as any); return { ...t, entries: [...t.entries, ...n.entries] } })
  base.send = async (_id: string, text: string) => { say({ type: "user_message", text }); setTimeout(() => say({ type: "assistant_message", text: `Demo reply. You sent ${text.length} characters:\n\n> ${text}` }), 700) }
  createRoot(renderer).render(<AppRoot state={state} onQuit={() => {}} />)
  return state
}
