import { chromium } from "playwright"; import { spawn } from "node:child_process"
const srv = spawn("bun", ["serve.ts", "8099"], { stdio: "pipe" }); await new Promise((r) => srv.stdout.once("data", r))
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1360, height: 800 }, deviceScaleFactor: 2 }); const log = []; let bytes = 0
p.on("console", (m) => log.push(m.text().slice(0, 300))); p.on("response", (r) => (bytes += Number(r.headers()["x-size"] ?? 0)))
const shot = (n) => p.screenshot({ path: `p-${n}.png` }), ev = (f, a) => p.evaluate(f, a), wait = (t) => p.waitForTimeout(t)
const fps = async (ms) => ev((ms) => new Promise((r) => { const g = []; let l = performance.now(), s = l; const f = (t) => { g.push(t - l); l = t; t - s < ms ? requestAnimationFrame(f) : (g.sort((a, b) => a - b), r({ frames: g.length, p50: +g[g.length >> 1].toFixed(1), p95: +g[Math.floor(g.length * .95)].toFixed(1), max: +g.at(-1).toFixed(1) })) }; requestAnimationFrame(f) }), ms)
const lat = async () => ev(() => { const l = window.lat.sort((a, b) => a - b); const o = { n: l.length, p50: +l[l.length >> 1]?.toFixed(1), p95: +l[Math.floor(l.length * .95)]?.toFixed(1) }; window.lat = []; return o })
const out = {}
try {
  await p.goto("http://127.0.0.1:8099/"); await p.waitForFunction(() => window.marks?.painted || window.errors?.length, null, { timeout: 20000 }).catch(() => log.push("TIMEOUT")); await wait(500)
  out.marks = await ev(() => window.marks); out.gz = bytes; await shot("1-start")
  await p.keyboard.type("hello from chrome, typing a normal sentence", { delay: 30 }); await wait(200); out.typing = await lat(); await shot("2-typed")
  const s = ev(() => window.demo.stream()); out.streamFps = await fps(1500); await s; await wait(300); await shot("3-stream")
  out.long = await ev(async () => { const t = performance.now(); window.demo.long(400); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return Math.round(performance.now() - t) }); await wait(1500); await ev(() => (window.lat = []))
  await p.keyboard.type("typing with a long conversation", { delay: 30 }); await wait(200); out.typingLong = await lat()
  await p.mouse.move(700, 300); const f = fps(1500); for (let i = 0; i < 40; i++) { await p.mouse.wheel(0, -300); await wait(20) } out.scrollLong = await f; await shot("4-long")
  await ev(() => window.demo.diff()); await wait(400); await shot("5-diff")
  await p.keyboard.press("F2"); await wait(500); out.floodMs = Math.round(await ev(() => window.demo.flood(20000))); out.floodFps = await fps(1000); await shot("6-terminal")
  await ev(() => (window.lat = [])); await p.keyboard.type("ls -la in the shell", { delay: 30 }); await wait(200); out.typingTerm = await lat()
  out.heap = await ev(() => Math.round(performance.memory.usedJSHeapSize / 1e6)); await shot("7-termtyped")
} catch (e) { log.push("EXC " + e.message) }
out.errors = await ev(() => window.errors); console.log(JSON.stringify(out, null, 1), [...new Set(log)].slice(0, 8)); await b.close(); srv.kill()
