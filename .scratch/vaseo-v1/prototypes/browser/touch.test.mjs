import { chromium } from "playwright"
const B = process.env.URL ?? "http://127.0.0.1:8099/", b = await chromium.launch(); const R = {}
for (const [name, w, h] of [["folded", 382, 580], ["open-landscape", 951, 585], ["open-portrait", 669, 867]]) {
  const c = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }), p = await c.newPage(), cdp = await c.newCDPSession(p), r = (R[name] = {})
  const wait = (t) => p.waitForTimeout(t), ev = (f, a) => p.evaluate(f, a), pane = () => ev(() => touchUi.pane()), shot = async (n) => { await wait(350); await p.screenshot({ path: `t-${name}-${n}.png` }) }
  const T = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] })
  const swipe = async (x, y, x2, y2, n = 10) => { await T("touchStart", x, y); for (let i = 1; i <= n; i++) { await T("touchMove", x + ((x2 - x) * i) / n, y + ((y2 - y) * i) / n); await wait(12) } await T("touchEnd") }
  const tap = async (x, y) => { await T("touchStart", x, y); await wait(40); await T("touchEnd"); await wait(300) }, nav = async (id) => { await p.tap(`#nav [data-id=${id}]`); await wait(300) }
  const text = () => ev(() => { const o = []; for (let y = 0; y < term.rows; y++) o.push(term.buffer.active.getLine(y)?.translateToString(true) ?? ""); return o })
  const find = async (s) => { const t = await text(), y = t.findIndex((l) => l.includes(s)); if (y < 0) return null; const x = t[y].indexOf(s); return ev(([x, y]) => { const r = document.querySelector("#term canvas").getBoundingClientRect(); return [r.left + ((x + 1.5) * r.width) / term.cols, r.top + ((y + 0.5) * r.height) / term.rows] }, [x, y]) }
  const tapText = async (s) => { const q = await find(s); if (!q) return false; await tap(...q); return true }
  try {
    await p.goto(B); await p.waitForFunction(() => window.touchUi || window.errors?.length); await wait(500); r.grid = await ev(() => [term.cols, term.rows]); r.start = await pane(); await shot("chat")
    await ev(() => demo.long(60)); await wait(500); const t0 = (await text()).join("\n"), cx = w * 0.7
    await swipe(cx, h * 0.25, cx, h * 0.55); await wait(900); r.scrolls = (await text()).join("\n") !== t0
    await p.tap("#msg"); await p.keyboard.type("hello from touch"); await wait(200); r.navHiddenTyping = await ev(() => document.getElementById("nav").hidden); await p.tap("#send"); await wait(1200); r.sent = (await text()).join("\n").includes("hello from touch"); await ev(() => document.activeElement.blur()); await wait(200); await shot("sent")
    await nav("spaces"); r.spaces = await pane(); await shot("spaces"); r.tapWorkspace = await tapText("Fix flaky"); r.afterTap = [await pane(), await ev(() => Object.values(demo.state.ui.getState().selectedWorkspace)[0])]; await shot("waiting")
    r.tapAsk = await tapText("asks"); r.modal = await ev(() => demo.state.ui.getState().modal?.kind ?? null); await shot("question"); r.pick = await tapText("Retry the click"); await wait(200); const qa = (await text()).join("\n"); await swipe(w / 2, h * 0.5, w / 2, h * 0.2); await wait(900); r.qScroll = (await text()).join("\n") !== qa; r.seesSubmit = !!(await find("Send answers")); await shot("picked"); await tap(3, 3); r.closed = await ev(() => demo.state.ui.getState().modal === null)
    if (r.grid[0] < 60) { await swipe(80, h * 0.4, 300, h * 0.4); await wait(300); r.swipeRight = await pane(); await swipe(300, h * 0.4, 80, h * 0.4); await wait(300); r.swipeLeft = await pane() }
    await nav("spaces"); await tapText("Checkout red"); await nav("changes"); r.changes = await pane(); await shot("changes"); r.tapFile = await tapText("card-field.tsx"); r.diff = await ev(() => demo.state.ui.getState().diffPath); await shot("diff"); if (r.grid[0] < 60) { await swipe(80, h * 0.4, 300, h * 0.4); await wait(300); r.swipeBack = [await pane(), await ev(() => demo.state.ui.getState().diffPath)] }
    await nav("terminal"); r.term = await pane(); r.keysShown = await ev(() => !document.getElementById("bar").hidden); await wait(300); await ev(() => demo.flood(200)); await shot("terminal")
    await ev(() => document.activeElement.blur()); await wait(200); await nav("more"); await shot("more"); r.moreTap = await tapText("Settings"); r.modal2 = await ev(() => demo.state.ui.getState().modal?.kind ?? null)
    await tap(3, 3); await nav("spaces"); const q = await find("Rate limiter"); if (q) { await T("touchStart", ...q); await wait(700); await T("touchEnd"); await wait(300) } r.longPress = await ev(() => demo.state.ui.getState().modal?.kind ?? null); await shot("menu")
    r.targets = await ev(() => [...document.querySelectorAll("#nav button")].map((x) => x.getBoundingClientRect()).map((x) => Math.round(Math.min(x.width, x.height)))[0])
  } catch (e) { r.exc = e.message.slice(0, 300) } r.errors = await ev(() => window.errors); await c.close() }
console.log(JSON.stringify(R, null, 0).replace(/"(folded|open-[a-z]+)"/g, "\n$1")); await b.close()
