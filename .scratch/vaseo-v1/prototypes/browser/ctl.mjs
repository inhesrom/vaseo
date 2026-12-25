import { chromium } from "playwright"; import { spawn } from "node:child_process"
const srv = spawn("bun", ["serve.ts", "8098"], { stdio: "pipe" }); await new Promise((r) => srv.stdout.once("data", r))
const F = () => new Promise((r) => { const g = []; let l = performance.now(), s = l; const f = (t) => { g.push(t - l); l = t; t - s < 2000 ? requestAnimationFrame(f) : (g.sort((a, b) => a - b), r({ fps: g.length / 2, p50: Math.round(g[g.length >> 1]), p95: Math.round(g[Math.floor(g.length * .95)]) })) }; requestAnimationFrame(f) })
for (const scale of [1, 2]) { const b = await chromium.launch(); const o = { viewport: { width: 1360, height: 800 }, deviceScaleFactor: scale }
  const p = await b.newPage(o); await p.setContent("<body style='background:#123'>"); console.log("scale", scale, "blank", JSON.stringify(await p.evaluate(F)))
  await p.setContent("<canvas id=c style='width:1360px;height:800px'></canvas>"); await p.evaluate((s) => { const c = document.getElementById("c"); c.width = 1360 * s; c.height = 800 * s; const x = c.getContext("2d"); const f = () => { x.fillStyle = `hsl(${Math.random() * 360} 50% 50%)`; x.fillRect(5, 5, 20, 20); requestAnimationFrame(f) }; f() }, scale); console.log("  bare canvas, one small rect per frame", JSON.stringify(await p.evaluate(F))); await p.close()
  const q = await b.newPage(o); await q.goto("http://127.0.0.1:8098/"); await q.waitForFunction(() => window.marks?.painted); await q.waitForTimeout(800); console.log("  vaseo idle", JSON.stringify(await q.evaluate(F))); await b.close() }
srv.kill()
