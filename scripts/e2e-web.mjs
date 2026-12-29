/**
 * Signs in to a throwaway daemon through `vaseo web`, in Chromium, and then runs the terminal
 * client inside a real terminal: E2E_URL=… E2E_PASSWORD=… node scripts/e2e-web.mjs
 */
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const { E2E_URL, E2E_PASSWORD, SHOTS } = process.env;
if (!E2E_URL || !E2E_PASSWORD || E2E_URL.includes(":6767")) throw new Error("Set E2E_URL and E2E_PASSWORD to a throwaway daemon");
const PORT = 8198;
const server = spawn("bun", ["src/index.tsx", "web", "--port", String(PORT), "--host", E2E_URL], { stdio: ["ignore", "pipe", "inherit"] });
await new Promise((r) => server.stdout.once("data", r));
const browser = await chromium.launch();
let failed = 0;
const check = (name, got, want = true) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`}`);
};
const context = await browser.newContext({ viewport: { width: 1300, height: 760 }, deviceScaleFactor: 2 });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const signIn = () => page.waitForFunction(() => document.getElementById("sign-in").open, null, { timeout: 15000 }).then(() => true, () => false);
const connected = () => page.waitForFunction(() => { const s = window.vaseo?.state.store.getState(); const h = s?.hosts[s.activeHostId]; return h?.connection.status === "connected" && Object.values(h.loaded).every(Boolean); }, null, { timeout: 15000 }).then(() => true, () => false);
const screen = () => page.evaluate(() => Array.from({ length: vaseo.term.rows }, (_, y) => vaseo.term.buffer.active.getLine(y)?.translateToString(true) ?? "").join("\n"));
const keys = async (...list) => { for (const k of list) await page.keyboard.press(k); await page.waitForTimeout(350); };
const sees = async (re, ms = 12000) => { for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(100)) if (re.test(await screen())) return true; return false; };

await page.goto(`http://127.0.0.1:${PORT}/`);
check("the page asks for the password", await signIn());
await page.fill("#password", "nope"); await page.keyboard.press("Enter");
await page.waitForTimeout(1500); check("a wrong one asks again, and says so", [await signIn(), /not accepted/.test(await page.textContent("#sign-in-message"))], [true, true]);
await page.fill("#password", E2E_PASSWORD); await page.keyboard.press("Enter");
check("the right one connects", await connected());

// A workspace, made the way a person would: A, a path, Enter.
const dir = mkdtempSync(join(tmpdir(), "vaseo-web-")); writeFileSync(join(dir, "hello.md"), "# hello from disk\n");
await keys("Shift+A"); await page.keyboard.type(dir); await keys("Enter");
check("a folder opens from the browser", await page.waitForFunction((d) => Object.values(vaseo.state.store.getState().hosts.page.workspaces).some((w) => w.workspaceDirectory?.endsWith(d.split("/").pop())), dir, { timeout: 15000 }).then(() => true, () => false));
if (await page.evaluate(() => !!vaseo.state.ui.getState().modal)) await keys("Escape");
await page.evaluate(() => vaseo.state.ui.actions.setFocus("main"));
await keys("Space", "Shift+T");
await page.waitForFunction(() => vaseo.state.ui.getState().focus === "terminal", null, { timeout: 10000 }).catch(() => {});
await page.waitForTimeout(1200); await page.keyboard.type("echo web-$((6*7))"); await keys("Enter");
check("a real shell answers in the browser", await sees(/web-42/));
// Full-screen programs save the window title and send codes the emulator only logs; both once killed the page.
await page.keyboard.type("printf '\\033[22;2t\\033[99t\\033[23;2t'; vi -u NONE hello.md"); await keys("Enter");
check("a full-screen program draws", await sees(/^.*~\s*$/m) && await sees(/# hello from disk/));
await page.keyboard.type(":q!"); await keys("Enter"); await page.keyboard.type("echo back-$((5*5))"); await keys("Enter");
check("and gives the shell back", await sees(/back-25/));
await keys("Control+Backslash", "Control+n"); await keys("Space", "Space"); await page.waitForTimeout(600); await page.keyboard.type("hello.md"); await page.waitForTimeout(300); await keys("Enter");
check("a file from the host opens", await sees(/hello from disk/));
if (SHOTS) await page.screenshot({ path: `${SHOTS}/e2e-web.png` });

await page.reload();
check("after a reload it signs in by itself", await connected());
check("and the same tabs are open", await sees(/hello from disk/));
await page.evaluate(() => vaseo.state.runtimes.forgetPassword("page"));
check("forgetting the password asks for it again", await signIn());
check("and nothing of it is left in the browser", await page.evaluate((p) => JSON.stringify(localStorage).includes(p), E2E_PASSWORD), false);
check("no page errors", errors, []);

// ── The terminal client, in a terminal of that same daemon, seen through the browser ──
await page.fill("#password", E2E_PASSWORD); await page.keyboard.press("Enter"); await connected();
await page.evaluate(() => vaseo.state.ui.actions.setFocus("main")); await keys("Space", "Shift+T"); await page.waitForTimeout(1500);
const config = mkdtempSync(join(tmpdir(), "vaseo-tui-"));
writeFileSync(join(config, "hosts.json"), JSON.stringify({ defaultHostId: "t", hosts: [{ id: "t", label: "testhost", url: E2E_URL }] }));
await page.keyboard.type(`cd ${process.cwd()} && VASEO_CONFIG_DIR=${config} ${process.env.BUN ?? "bun"} src/index.tsx`); await keys("Enter");
{ const ok = await sees(/Sign in to testhost/, 20000); check("the terminal client starts and asks for the password", ok); if (!ok) console.log(await screen()); }
await page.keyboard.type(E2E_PASSWORD); await page.waitForTimeout(300); check("without showing it", /•{8}/.test(await screen()) && !(await screen()).includes(E2E_PASSWORD)); await keys("Enter");
check("and connects", await sees(/● tes(thost|…)/, 15000));
await page.waitForTimeout(800); if (SHOTS) await page.screenshot({ path: `${SHOTS}/e2e-tui.png` });
await page.keyboard.type(" "); check("Space opens its key popup", await sees(/waiting for a key/)); if (SHOTS) await page.screenshot({ path: `${SHOTS}/e2e-tui-space.png` });
await page.keyboard.type("q"); check("and it quits cleanly, back to the shell", await sees(/[%$#❯]\s*$/m)); 
await browser.close(); server.kill();
console.log(failed ? `${failed} failed` : "all passed"); process.exit(failed ? 1 : 0);
