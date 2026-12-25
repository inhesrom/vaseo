/** Touch gestures, a normal text box and the bottom bar, around the terminal canvas. */
import { activeTerminal, selection } from "../keyboard/commands"
import { runCommand } from "../keyboard/dispatch"
import { tabsKey } from "../stores/ui"
import { parseTab } from "../ui/workspace/layout-model"
import { activateTab } from "../ui/workspace/tabs-model"
import { COMPACT_COLS } from "../util/touch"

export function mountTouch(state: any, term: any, emit: (d: string) => void, refit: () => void) {
  const $ = (id: string) => document.getElementById(id)!, surface = $("term"), root = $("root"), nav = $("nav"), form = $("compose") as HTMLFormElement, box = $("msg") as HTMLTextAreaElement, sendBtn = $("send") as HTMLButtonElement, keys = $("bar")
  const { ui, store, runtimes } = state, a = ui.actions; document.body.classList.add("touch")
  const compact = () => term.cols < COMPACT_COLS, sel = () => selection({ ui, store })
  const tabsNow = () => { const { hostId, workspaceId } = sel(); const key = hostId && workspaceId ? tabsKey(hostId, workspaceId) : ""; return { key, tabs: ui.getState().tabs[key] } }
  const pane = () => { const u = ui.getState(); return u.diffPath || u.filePath || (u.panelOpen && compact()) ? "changes" : u.sidebarVisible && compact() ? "spaces" : activeTerminal({ ui, store }) ? "terminal" : u.panelOpen ? "changes" : "chat" }
  const go = (to: string) => { const u = ui.getState(); a.closeModal()
    if (to !== "changes" && u.panelOpen) a.togglePanel(); if (to !== "changes") { a.setDiffPath(null); a.setFilePath(null) }
    if ((to === "spaces" || (to === "changes" && !compact())) && !u.sidebarVisible) a.toggleSidebar(); if (to !== "spaces" && u.sidebarVisible && compact()) a.toggleSidebar()
    if (to === "changes") { if (u.diffPath || u.filePath) { a.setDiffPath(null); a.setFilePath(null) } a.openPanel(u.panelTab === "files" && !u.panelOpen ? "changes" : u.panelTab) }
    if (to === "terminal" && !activeTerminal({ ui, store })) runCommand("terminal.toggle")
    if (to === "chat") { a.setFocus("main"); const { key, tabs } = tabsNow(), agent = (id: string) => parseTab(id).kind === "agent"; const back = tabs?.mru.find(agent) ?? tabs?.tabs.find(agent); if (back && !agent(tabs.active ?? "")) a.updateTabs(key, (s: any) => activateTab(s, back)) }
    (document.activeElement as HTMLElement)?.blur() }

  // The keyboard is up when the visible area is well short of the tallest seen at this width.
  const vv = window.visualViewport!, tallest = new Map<number, number>()
  const keyboardUp = () => { const w = Math.round(vv.width), top = Math.max(tallest.get(w) ?? 0, vv.height); tallest.set(w, top); return top - vv.height > 140 }

  // ---- bottom bar ----
  const tabs: [string, string, string][] = [["spaces", "▤", "Spaces"], ["chat", "●", "Chat"], ["changes", "±", "Changes"], ["terminal", "❯", "Terminal"], ["more", "⋯", "More"]]
  for (const [id, g, label] of tabs) { const b = document.createElement("button"); b.type = "button"; b.dataset.id = id; b.innerHTML = `<i>${g}</i><span>${label}</span><em hidden></em>`; b.onclick = () => (id === "more" ? (ui.getState().modal ? a.closeModal() : a.openModal({ kind: "palette" })) : go(id)); nav.append(b) }

  // ---- message box: a normal text field, sent as a whole ----
  const LINE = 22, PAD = 22
  /** With the on-screen keyboard up the box shows at least three lines, and up to half of what is left. */
  const grow = () => {
    const room = window.visualViewport!.height, up = keyboardUp()
    box.style.height = "auto"
    box.style.height = Math.max(up ? 3 * LINE + PAD : LINE + PAD, Math.min(box.scrollHeight, Math.max(3 * LINE + PAD, room * (up ? 0.5 : 0.4)))) + "px"
    paint()
  }
  box.addEventListener("input", () => { const s = sel(); if (s.agentId) a.setDraft(`${s.hostId}:${s.agentId}`, box.value); grow() })
  let shownFor = ""
  form.onsubmit = async (e) => { e.preventDefault(); const s = sel(); if (!s.agentId) return; const text = box.value.trim(), rt = runtimes.get(s.hostId), key = `${s.hostId}:${s.agentId}`
    try { if (!text) { if (busy()) await rt.cancel(s.agentId); return } box.value = ""; a.setDraft(key, ""); grow(); if (pane() === "chat" && !ui.getState().modal) { a.setFocus("main"); emit("G") } await rt.send(s.agentId, text) } catch (err: any) { if (!box.value) { box.value = text; a.setDraft(key, text); grow() } a.toast(`Not sent: ${err?.message ?? err}`, "error", 6000) } }
  const busy = () => { const g = sel().agent; return !!g && (g.activeTurn !== undefined ? !!g.activeTurn : g.status === "running") }

  // ---- keys: only for the terminal and dialogs ----
  let ctrl = false; const el: Record<string, HTMLButtonElement> = {}
  const key = (d: string) => { if (ctrl && d.length === 1) { d = String.fromCharCode(d.toUpperCase().charCodeAt(0) & 31); setCtrl(false) } emit(d) }
  const setCtrl = (v: boolean) => { ctrl = v; el.Ctrl!.classList.toggle("on", v) }
  for (const [n, d] of [["Esc", "\x1b"], ["Tab", "\t"], ["Ctrl", ""], ["←", "\x1b[D"], ["↓", "\x1b[B"], ["↑", "\x1b[A"], ["→", "\x1b[C"], ["⏎", "\r"], ["Aa", ""]] as const) { const b = (el[n] = document.createElement("button")); b.type = "button"; b.textContent = n
    for (const t of ["pointerdown", "mousedown"]) b.addEventListener(t, (e) => e.preventDefault())
    b.onclick = () => (n === "Ctrl" ? setCtrl(!ctrl) : n === "Aa" ? (surface.contains(document.activeElement) ? (document.activeElement as HTMLElement).blur() : term.focus()) : key(d)); keys.append(b) }

  // ---- what shows when ----
  let last = ""
  const paint = () => { const u = ui.getState(), p = pane(), s = sel(), modal = !!u.modal, typing = document.activeElement === box, inTerm = surface.contains(document.activeElement)
    const waiting = Object.values(s.host?.agents ?? {}).filter((g: any) => !g.archivedAt && g.pendingPermissions?.length).length, stop = !box.value.trim() && busy()
    const k = `${s.hostId}:${s.agentId ?? ""}`; if (k !== shownFor) { shownFor = k; box.value = u.drafts[k] ?? ""; queueMicrotask(grow) }
    form.hidden = modal || !s.agentId || !(p === "chat" || (!compact() && p === "changes" && !u.diffPath && !u.filePath)); keys.hidden = !(modal || p === "terminal"); nav.hidden = (typing || inTerm) && (compact() || keyboardUp())
    sendBtn.textContent = stop ? "■" : "↑"; sendBtn.setAttribute("aria-label", stop ? "Stop the agent" : "Send"); sendBtn.classList.toggle("stop", stop); sendBtn.disabled = !stop && !box.value.trim()
    box.placeholder = busy() ? "Steer the agent…" : "Message the agent…"
    for (const b of nav.children as any) { b.classList.toggle("on", b.dataset.id === (modal ? "more" : p)); if (b.dataset.id === "spaces") { const e = b.querySelector("em"); e.hidden = !waiting; e.textContent = waiting } }
    const sig = [form.hidden, keys.hidden, nav.hidden].join(); if (sig !== last) { last = sig; requestAnimationFrame(fit) } }
  ui.subscribe(paint); store.subscribe(paint); for (const t of ["focusin", "focusout"]) document.addEventListener(t, () => setTimeout(paint, 0))
  const fit = () => {
    if (window.scrollY) window.scrollTo(0, 0) // Safari scrolls the page to the field; the layout already makes room
    root.style.height = vv.height + "px"; root.style.top = vv.offsetTop + "px"
    const up = keyboardUp(); if (document.body.classList.toggle("keyboard", up) !== wasUp) { wasUp = up; grow() }
  }
  let wasUp = false, until = 0, settle: ReturnType<typeof setTimeout>
  // ghostty-web drops size changes that come close together, which left the app squashed after the
  // keyboard closed. Measure again once the size has stopped moving.
  new ResizeObserver(() => { clearTimeout(settle); settle = setTimeout(refit, 120) }).observe(surface)
  const follow = () => { fit(); if (performance.now() < until) requestAnimationFrame(follow) }
  // The keyboard slides in over about half a second, and not every step sends an event.
  for (const t of ["focusin", "focusout"]) document.addEventListener(t, () => { until = performance.now() + 900; requestAnimationFrame(follow) })
  vv.addEventListener("resize", fit); vv.addEventListener("scroll", fit); addEventListener("orientationchange", () => { tallest.clear(); fit() }); fit()

  // ---- gestures ----
  const cell = (t: { clientX: number; clientY: number }) => { const r = surface.querySelector("canvas")!.getBoundingClientRect(); return { x: Math.max(1, Math.min(term.cols, Math.floor(((t.clientX - r.left) / r.width) * term.cols) + 1)), y: Math.max(1, Math.min(term.rows, Math.floor(((t.clientY - r.top) / r.height) * term.rows) + 1)), h: r.height / term.rows } }
  const click = (b: number, c: { x: number; y: number }) => { emit(`\x1b[<${b};${c.x};${c.y}M`); emit(`\x1b[<${b};${c.x};${c.y}m`) }
  let g: any = null, glide = 0
  const scroll = (px: number, c: any) => { g.acc += px; while (Math.abs(g.acc) >= c.h) { const up = g.acc > 0; g.acc -= up ? c.h : -c.h; emit(`\x1b[<${up ? 64 : 65};${c.x};${c.y}M`) } }
  const stopGlide = () => { const was = glide !== 0; cancelAnimationFrame(glide); glide = 0; return was }
  const on = (t: string, f: (e: TouchEvent) => void) => surface.addEventListener(t, (e) => { e.preventDefault(); e.stopImmediatePropagation(); f(e as TouchEvent) }, { capture: true, passive: false })
  on("touchstart", (e) => { const caught = stopGlide(); if (e.touches.length > 1) { clearTimeout(g?.hold); g = null; return } const t = e.touches[0]!; g = { x: t.clientX, y: t.clientY, ly: t.clientY, lt: performance.now(), v: 0, acc: 0, c: cell(t), mode: caught ? "caught" : "" }; const me = g; g.hold = setTimeout(() => { if (g === me && !g.mode) { g.mode = "held"; click(2, g.c) } }, 500) })
  on("touchmove", (e) => { if (!g || g.mode === "held") return; const t = e.touches[0]!, dx = t.clientX - g.x, dy = t.clientY - g.y, now = performance.now()
    if (g.mode === "" || g.mode === "caught") { if (Math.hypot(dx, dy) < 9) return; clearTimeout(g.hold); g.mode = Math.abs(dx) > Math.abs(dy) * 1.5 ? "side" : "scroll"; g.ly = t.clientY; g.lt = now; return }
    if (g.mode === "scroll") { const d = t.clientY - g.ly, dt = Math.max(1, now - g.lt); g.v = 0.7 * (d / dt) + 0.3 * g.v; g.ly = t.clientY; g.lt = now; scroll(d, g.c) } })
  on("touchend", (e) => { if (!g) return; clearTimeout(g.hold); const t = e.changedTouches[0]!, dx = t.clientX - g.x, me = g
    if (me.mode === "") { click(0, me.c); if (document.activeElement === box) box.blur(); if (pane() === "terminal" && !ui.getState().modal) term.focus(); return }
    if (me.mode === "side" && Math.abs(dx) > 60 && !ui.getState().modal) { const order = compact() ? ["spaces", "chat", "changes"] : ["chat", "changes"], i = order.indexOf(pane()); if (dx > 0 && compact() && (ui.getState().diffPath || ui.getState().filePath)) return go("changes"); if (i >= 0) { const n = order[i + (dx < 0 ? 1 : -1)]; if (n) go(n) } return }
    if (me.mode === "scroll" && performance.now() - me.lt < 60 && Math.abs(me.v) > 0.15) { let v = me.v, p = performance.now(); const f = (n: number) => { const dt = Math.min(40, n - p); p = n; if (g !== me) return; scroll(v * dt, me.c); v *= Math.exp(-dt / 325); glide = Math.abs(v) > 0.03 ? requestAnimationFrame(f) : 0 }; glide = requestAnimationFrame(f) } })
  on("touchcancel", () => { clearTimeout(g?.hold); g = null })
  // Folding goes from two panes to one: stay on the conversation, not the list beside it.
  let was = compact(); term.onResize(() => { const now = compact(); if (now && !was && ui.getState().sidebarVisible && sel().workspaceId) a.toggleSidebar(); was = now; paint() })
  if (was && sel().workspaceId) go("chat"); paint(); (window as any).vaseoTouch = { pane, go }
  return key
}
