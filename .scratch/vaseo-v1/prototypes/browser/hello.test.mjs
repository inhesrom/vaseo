import { chromium, webkit } from "playwright"; import { spawn } from "node:child_process"
const srv = spawn("bun", ["serve.ts", "8099"], { stdio: "pipe" }); await new Promise((r) => srv.stdout.once("data", r))
for (const [name, t] of [["chromium", chromium], ["webkit", webkit]]) { const b = await t.launch(); try {
  const p = await b.newPage({ viewport: { width: 1000, height: 640 }, deviceScaleFactor: 2 }); const log = []; let bytes = 0
  p.on("console", (m) => log.push(m.text())); p.on("response", (r) => (bytes += Number(r.headers()["x-size"] ?? 0)))
  await p.goto("http://127.0.0.1:8099/"); await p.waitForFunction(() => window.marks?.painted || window.errors?.length, null, { timeout: 20000 }).catch(() => log.push("TIMEOUT"))
  await p.waitForTimeout(300); const c = p.locator("#term"); await c.click({ position: { x: 100, y: 130 } }).catch(() => {}); await p.keyboard.type("jjj hello"); await p.keyboard.press("Control+w"); await p.keyboard.type("x"); await p.mouse.move(300, 450); await p.mouse.wheel(0, 200); await p.waitForTimeout(400)
  await p.screenshot({ path: `shot-${name}.png` }); console.log(name, JSON.stringify(await p.evaluate(() => ({ marks, errors }))), "gz bytes", bytes, log.slice(0, 8)) } finally { await b.close() } }
srv.kill()
