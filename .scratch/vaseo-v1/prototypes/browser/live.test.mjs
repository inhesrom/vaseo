import { chromium } from "playwright"; import { spawn } from "node:child_process"
const srv = spawn("bun", ["serve.ts", "8098"], { stdio: "pipe" }); await new Promise((r) => srv.stdout.once("data", r)); const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1200, height: 700 } })
await p.goto("http://127.0.0.1:8098/"); console.log("default url", await p.inputValue("#url")); await p.fill("#url", "ws://127.0.0.1:9/ws"); await p.fill("#pw", "not-a-real-password"); await p.click("form button"); await p.waitForFunction(() => window.marks?.painted); await p.waitForTimeout(1500)
console.log(JSON.stringify(await p.evaluate(() => ({ status: live.status(), errors, storage: Object.keys(localStorage), login: window.login ?? null })))); await b.close(); srv.kill()
