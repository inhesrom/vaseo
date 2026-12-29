/**
 * Drives the built web client in Chromium with demo data, by keyboard and by touch, at desktop
 * and iPhone Duo sizes: bun run check:web. Set SHOTS=<dir> to keep screenshots.
 */
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const PORT = 8197, URL_ = `http://127.0.0.1:${PORT}/?demo`, SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const server = spawn("bun", ["src/index.tsx", "web", "--port", String(PORT), "--host", "127.0.0.1:9"], { stdio: ["ignore", "pipe", "inherit"] });
await new Promise((r) => server.stdout.once("data", r));
const browser = await chromium.launch();
let failed = 0;
const expect = (name, got, want = true) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`}`);
};

async function open(name, options) {
  const page = await (await browser.newContext({ deviceScaleFactor: 2, ...options })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(URL_);
  await page.waitForFunction(() => document.body.classList.contains("ready") || !document.getElementById("problem").hidden);
  await page.waitForTimeout(500);
  const ev = (f, a) => page.evaluate(f, a);
  const text = () => ev(() => Array.from({ length: vaseo.term.rows }, (_, y) => vaseo.term.buffer.active.getLine(y)?.translateToString(true) ?? "").join("\n"));
  const find = (s, dx = 1.5, cols = 999) => ev(([s, dx, cols]) => {
    const { term } = vaseo, r = document.querySelector("#term canvas").getBoundingClientRect();
    for (let y = 0; y < term.rows; y++) {
      const x = (term.buffer.active.getLine(y)?.translateToString(true) ?? "").slice(0, cols).indexOf(s);
      if (x >= 0) return [r.left + ((x + dx) * r.width) / term.cols, r.top + ((y + 0.5) * r.height) / term.rows];
    }
    return null;
  }, [s, dx, cols]);
  const shot = async (n) => { if (SHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${name}-${n}.png` }); } };
  return { page, errors, ev, text, find, shot, wait: (t) => page.waitForTimeout(t), ui: (k) => ev((k) => vaseo.state.ui.getState()[k], k) };
}
export { open, expect };

/** Shows an answer with links in it, then presses each and expects a new tab at its address. */
async function links(name, t, press) {
  await t.page.context().route("https://example.com/**", (r) => r.fulfill({ body: "ok" }));
  await t.ev(() => {
    const { ui, store } = vaseo.state, key = `demo:${ui.getState().tabs["demo:w-checkout"].active}`;
    store.actions.updateTimeline(key, (s) => ({ ...s, entries: [...s.entries, { ...s.entries.at(-1), key: "links", item: { type: "assistant_message", text: "Read [the guide](https://example.com/guide) or https://example.com/bare." } }] }));
  });
  await t.wait(400); await t.shot("links");
  for (const [text, url] of [["the guide", "https://example.com/guide"], ["bare.", "https://example.com/bare"]]) { // the address wraps on narrow screens
    const at = await t.find(text);
    const opened = t.page.context().waitForEvent("page", { timeout: 3000 }).catch(() => null);
    if (at) await press(...at);
    const tab = await opened;
    await tab?.waitForURL(url, { timeout: 3000 }).catch(() => {});
    expect(`${name}: pressing "${text}" opens it`, tab?.url(), url); await tab?.close();
  }
}

/** Shows an answer with an image, and expects the real picture exactly where the terminal has it. */
async function images(name, t, press) {
  await t.ev(() => {
    const { ui, store } = vaseo.state, key = `demo:${ui.getState().tabs["demo:w-checkout"].active}`;
    store.actions.updateTimeline(key, (s) => ({ ...s, entries: [...s.entries, { ...s.entries.at(-1), key: "image", item: { type: "assistant_message", text: "The result:\n\n![Four stripes](/tmp/stripes.png)" } }] }));
  });
  await t.wait(900); await t.shot("image");
  const at = () => t.ev(() => { const el = document.querySelector("#pictures img"); if (!el) return null; const r = el.getBoundingClientRect(), c = document.querySelector("#term canvas").getBoundingClientRect(); return { loaded: el.naturalWidth, inside: r.left >= c.left && r.right <= c.right + 1, shape: Math.abs(r.width / r.height - 640 / 360) < 0.12, shown: el.style.display !== "none" }; });
  expect(`${name}: an image in an answer shows`, await at(), { loaded: 640, inside: true, shape: true, shown: true });
  const viewer = () => t.ev(() => { const v = document.getElementById("viewer"); return [v.open, v.open && v.querySelector("img").naturalWidth]; });
  const middle = await t.ev(() => { const r = document.querySelector("#pictures img").getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
  await press(...middle); await t.wait(300); await t.shot("image-large"); expect(`${name}: pressing it shows it large`, await viewer(), [true, 640]);
  if (name === "desktop") await t.page.keyboard.press("Escape"); else await t.page.tap("#viewer"); await t.wait(300); expect(`${name}: and closes`, await viewer(), [false, false]);
  await t.ev(() => vaseo.state.ui.actions.openModal({ kind: "settings", section: "appearance" })); await t.wait(300); await t.shot("image-behind");
  await t.ev(() => vaseo.state.ui.actions.closeModal()); await t.wait(300);
  await t.ev(() => { const { ui, store } = vaseo.state, key = `demo:${ui.getState().tabs["demo:w-checkout"].active}`; store.actions.updateTimeline(key, (s) => ({ ...s, entries: s.entries.filter((e) => e.key !== "image") })); }); await t.wait(400);
  expect(`${name}: and goes with its message`, await t.ev(() => document.querySelectorAll("#pictures img").length), 0);
}

async function touch(name, width, height, panes) {
  const t = await open(name, { viewport: { width, height }, hasTouch: true, isMobile: true });
  const cdp = await t.page.context().newCDPSession(t.page);
  const send = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  const tap = async (x, y, hold = 40) => { await send("touchStart", x, y); await t.wait(hold); await send("touchEnd"); await t.wait(300); };
  const swipe = async (x, y, x2, y2) => { await send("touchStart", x, y); for (let i = 1; i <= 10; i++) { await send("touchMove", x + ((x2 - x) * i) / 10, y + ((y2 - y) * i) / 10); await t.wait(12); } await send("touchEnd"); await t.wait(900); };
  const tapText = async (s, hold) => { const at = await t.find(s); if (at) await tap(...at, hold); return !!at; };
  const nav = async (id) => { await t.page.tap(`#nav [data-id=${id}]`); await t.wait(300); };
  const pane = () => t.ev(() => vaseoTouch.pane());
  await t.shot("chat");
  await t.page.focus("#msg"); await t.page.fill("#msg", "look at @luhn"); await t.wait(200);
  expect(`${name}: @ suggests files`, await t.ev(() => [...document.querySelectorAll("#hints button")].map((b) => b.textContent)), ["luhn.ts"]);
  await t.page.tap("#hints button"); expect(`${name}: and fills one in`, await t.page.inputValue("#msg"), "look at @src/checkout/luhn.ts ");
  await t.page.fill("#msg", "/fo"); await t.wait(100); expect(`${name}: / suggests commands`, await t.ev(() => document.querySelector("#hints button")?.textContent), "/fork"); await t.shot("hints");
  await t.page.setInputFiles("#images", { name: "a.png", mimeType: "image/png", buffer: Buffer.from("89504e470d0a1a0a", "hex") }); await t.wait(150);
  expect(`${name}: an image is attached`, await t.ev(() => Object.values(vaseo.state.ui.getState().images)[0]?.map((i) => i.mimeType)), ["image/png"]); await t.page.tap("#attach");
  await t.page.fill("#msg", ""); await t.ev(() => document.activeElement.blur()); await t.wait(150);
  await t.page.fill("#msg", "hello by touch"); await t.page.tap("#send"); await t.wait(1100);
  expect(`${name}: message sent and shown`, (await t.text()).includes("hello by touch"));
  await t.ev(() => document.activeElement.blur()); await t.wait(200); await tapText("hello by touch", 700);
  expect(`${name}: long press shows a message as text`, await t.ev(() => [document.getElementById("copy").open, document.getElementById("copy-text").textContent]), [true, "hello by touch"]); await t.shot("copy");
  await t.page.tap("#copy-close"); await t.wait(150); expect(`${name}: and closes`, await t.ui("modal"), null);
  await htmlPage(name, t, tap); await nav("chat");
  await links(name, t, tap);
  await images(name, t, tap);
  await t.ev(() => vaseo.state.ui.actions.openModal({ kind: "settings", section: "appearance" })); await t.wait(250); await t.shot("settings");
  const size = () => t.ev(() => [vaseo.state.settings.getState().settings.textSize, vaseo.term.options.fontSize, vaseo.term.cols]);
  const tapBack = async () => { const at = await t.ev(() => { for (let y = 0; y < vaseo.term.rows; y++) { const l = vaseo.term.buffer.active.getLine(y).translateToString(); const m = /‹ \d+ ›/.exec(l); if (m) { const r = document.querySelector("#term canvas").getBoundingClientRect(); return [r.left + ((m.index + 0.5) * r.width) / vaseo.term.cols, r.top + ((y + 0.5) * r.height) / vaseo.term.rows]; } } }); await tap(...at); await t.wait(350); };
  const [, , colsWere] = await size(); const wasPane = await t.ev(() => vaseoTouch.pane()); for (let i = 0; i < 6; i++) await tapBack();
  const small = await size(); expect(`${name}: text gets smaller by tapping, and more fits`, [small[0], small[1], small[2] > colsWere * 1.3], [9, 9, true]); await t.shot("small-text-settings");
  await tapText("Text size"); await t.wait(350); expect(`${name}: and larger again`, (await size())[0], 10);
  await t.ev(() => vaseo.state.ui.actions.closeModal()); await t.wait(200); expect(`${name}: the layout stays the same`, await t.ev(() => vaseoTouch.pane()), wasPane); await t.shot("small-text");
  await t.ev(() => vaseo.state.settings.actions.update({ textSize: undefined })); await t.wait(400); expect(`${name}: the default comes back`, (await size())[2], colsWere);
  await t.ev(() => vaseo.state.ui.actions.openModal({ kind: "settings", section: "appearance" })); await t.wait(250);
  await tapText("Animations"); expect(`${name}: a setting changes with a tap`, await t.ev(() => vaseo.state.settings.getState().settings.reduceMotion), true); await tapText("Animations");
  await tapText("Keyboard"); await t.wait(150); await t.shot("settings-keys"); await tapText("Next match"); await t.wait(200); await t.shot("keys");
  expect(`${name}: and keys open for editing`, (await t.ui("modal"))?.kind, "keys"); await tapText("esc back"); await t.wait(150); await tapText("✕"); await t.wait(150); expect(`${name}: settings close with a tap`, await t.ui("modal"), null);
  const before = await t.text(); await swipe(width * 0.7, height * 0.25, width * 0.7, height * 0.55);
  expect(`${name}: swipe scrolls`, (await t.text()) !== before);
  await t.ev(() => document.activeElement.blur()); await t.wait(150);
  await nav("spaces"); await t.shot("spaces"); await tapText("Fix flaky");
  expect(`${name}: tap opens a workspace`, [await pane(), await t.ev(() => vaseo.state.ui.getState().selectedWorkspace.demo)], ["chat", "w-flaky"]);
  await tapText("asks"); expect(`${name}: tap opens the question`, (await t.ui("modal"))?.kind, "permissions"); await t.shot("question");
  await tap(3, 3); expect(`${name}: tap outside closes it`, await t.ui("modal"), null);
  await nav("spaces"); await tapText("Checkout red"); await nav("changes"); await t.shot("changes"); await tapText("brands.ts");
  expect(`${name}: tap opens a diff`, await t.ui("diffPath"), "src/checkout/brands.ts"); await t.shot("diff");
  await nav("terminal"); expect(`${name}: terminal shows its keys`, await t.ev(() => !document.getElementById("bar").hidden)); await t.shot("terminal");
  await t.ev(() => document.activeElement.blur()); await t.wait(150);
  await nav("spaces"); { const plus = await t.find("+", 0.5, 38); /* the sidebar's, not the tab bar's */ if (plus) await tap(...plus); await t.wait(500); await t.shot("new-workspace");
    expect(`${name}: + opens New workspace, with its button in reach`, [(await t.ui("modal"))?.kind, (await t.text()).includes("Create")], ["newWorkspace", true]);
    await tapText("From"); await t.wait(500); await t.shot("new-workspace-from"); await tapText("#42"); await t.wait(300); expect(`${name}: a pull request can be tapped`, (await t.ui("newWorkspace"))?.form.start?.number, 42);
    await tapText("Create"); await t.wait(400); expect(`${name}: what goes wrong is said in the form`, /no\W+projects\W+on\W+disk/.test(await t.text())); await t.shot("new-workspace-error");
    await tapText("✕"); await t.wait(200); expect(`${name}: and it closes`, await t.ui("modal"), null); }
  await nav("spaces"); await tapText("Rate limiter", 700); expect(`${name}: long press opens a menu`, (await t.ui("modal"))?.kind, "sidebarMenu");
  await tap(3, 3); expect(`${name}: no page errors`, t.errors, []);
  // The on-screen keyboard: same width, much less height.
  await nav("chat"); await t.page.focus("#msg"); await t.page.setViewportSize({ width, height: height - 300 }); await t.wait(1100);
  await t.page.fill("#msg", Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join("\n")); await t.wait(200);
  const m = await t.ev(() => { const r = document.getElementById("msg").getBoundingClientRect(); return { lines: Math.floor((r.height - 22) / 22), below: Math.round(r.bottom - visualViewport.height), chat: vaseo.term.rows, wide: r.width / innerWidth, nav: !document.getElementById("nav").hidden }; });
  console.log(`     ${name} with keyboard: ${JSON.stringify(m)}`);
  expect(`${name}: message box stays above the keyboard with room to read`, [m.below <= 0, m.lines >= 4, m.chat >= 4, m.wide > 0.8, m.nav], [true, true, true, true, false]); await t.shot("keyboard");
  await t.page.fill("#msg", ""); await t.wait(150);
  expect(`${name}: an empty box still shows three lines`, await t.ev(() => document.getElementById("msg").offsetHeight), 88);
  await t.ev(() => document.activeElement.blur()); await t.page.setViewportSize({ width, height }); await t.wait(1100);
  expect(`${name}: it shrinks back when the keyboard closes`, await t.ev(() => document.getElementById("msg").offsetHeight), 44);
  expect(`${name}: and the app fills the screen again`, await t.ev(() => document.getElementById("term").clientHeight - document.querySelector("#term canvas").getBoundingClientRect().height < 20));
  if (panes === 1) {
    await nav("spaces"); await tapText("Checkout red"); await nav("chat");
    const active = () => t.ev(() => vaseo.state.ui.getState().tabs["demo:w-checkout"].active), from = await active(), at = (await t.find("›", 0.5)) ?? (await t.find("‹", 0.5)); if (at) await tap(...at);
    expect(`${name}: the tab arrow shows the next hidden tab`, [!!at, (await active()) !== from], [true, true]);
  }
  if (panes === 2) {
    const cols = () => t.ev(() => vaseo.term.cols), arrow = async (s) => { const at = await t.find(s, 0.5, s === "‹" ? 60 : 5); if (at) await tap(...at); return !!at; };
    expect(`${name}: the arrow collapses the sidebar`, [await arrow("‹"), await t.ui("sidebarVisible")], [true, false]); await t.shot("collapsed");
    expect(`${name}: status marks still switch workspace`, [await arrow("○"), await t.ev(() => vaseo.state.ui.getState().selectedWorkspace.demo), await t.ui("sidebarVisible")], [true, "w-rate", false]);
    expect(`${name}: the arrow opens it again`, [await arrow("›"), await t.ui("sidebarVisible")], [true, true]);
    await arrow("‹"); await nav("changes"); expect(`${name}: Changes brings the left side back`, await t.ui("sidebarVisible"));
    await nav("chat"); await t.page.fill("#msg", "draft"); await t.page.setViewportSize({ width: 382, height: 580 }); await t.wait(700);
    expect(`${name}: folding keeps the chat and draft`, [await pane(), await t.page.inputValue("#msg")], ["chat", "draft"]);
  }
  await t.page.context().close();
}

/** Opens an HTML file: its text in the pane, then the page itself, which may not run or fetch anything. */
async function htmlPage(name, t, press) {
  const left = []; await t.page.context().route("https://example.com/pixel.png", (r) => { left.push(r.request().url()); return r.abort(); }); // what the page's policy blocks never gets here
  const was = await t.ev(() => vaseo.state.ui.getState().tabs["demo:w-checkout"].active);
  const title = await t.page.title();
  await t.ev(() => { const { ui } = vaseo.state; ui.actions.openFile("docs/coverage.html"); ui.actions.setFocus("main"); }); await t.wait(500); await t.shot("html");
  expect(`${name}: an HTML file is drawn, not listed`, [/Coverage\W+report/.test(await t.text()), (await t.text()).includes("<h1>")], [true, false]);
  const at = await t.find("open ↗"); if (at) await press(...at); await t.wait(600); await t.shot("html-page");
  const frame = t.page.frames().find((f) => f !== t.page.mainFrame());
  expect(`${name}: open shows the page with its own styles`, frame && await frame.locator("h1").evaluate((e) => [e.textContent, getComputedStyle(e).color], null, { timeout: 2000 }).catch((e) => String(e)), ["Coverage report", "rgb(200, 30, 90)"]);
  expect(`${name}: its scripts do not run and its pictures are not fetched`, [await frame?.locator("body").getAttribute("data-ran", { timeout: 2000 }), await t.page.title() === title, left], [null, true, []]);
  await t.page.click("#page button"); await t.wait(200); expect(`${name}: and closes`, await t.ev(() => document.getElementById("page").open), false);
  await t.ev((was) => { const { ui } = vaseo.state; ui.actions.closeTab("demo:w-checkout"); ui.actions.showTab("demo:w-checkout", was); }, was); await t.wait(200);
}

const d = await open("desktop", { viewport: { width: 1360, height: 800 } });
expect("desktop: agents and terminals have tabs", await d.ev(() => vaseo.state.ui.getState().tabs["demo:w-checkout"].tabs), ["a-checkout", "a-checkout-2", "term:t1"]);
expect("desktop: starts", (await t0(d)).includes("Checkout redesign"));
await d.ev(() => vaseo.state.ui.actions.setFocus("main")); await d.page.keyboard.press("i"); await d.wait(150); await d.page.keyboard.type("still a keyboard app"); await d.wait(300);
expect("desktop: i starts writing", (await d.text()).includes("still a keyboard app")); await d.page.keyboard.press("Escape"); await d.wait(150);
await d.shot("chat"); { const at = await d.find("‹", 0.5); await d.page.mouse.click(...at); await d.wait(300); expect("desktop: clicking the arrow collapses the sidebar", await d.ui("sidebarVisible"), false); await d.shot("collapsed");
  const back = await d.find("›", 0.5); await d.page.mouse.click(...back); await d.wait(300); expect("desktop: and opens it", await d.ui("sidebarVisible")); }
{ const row = () => d.ev(() => { const { ui, term } = { ui: vaseo.state.ui, term: vaseo.term }; const r = []; for (let y = 0; y < term.rows; y++) { const l = term.buffer.active.getLine(y); for (let x = 0; x < term.cols; x++) if (l.getCell(x)?.getBgColor() === 0xa6e3a1) r.push(y); } return r; });
  await d.ev(() => vaseo.state.ui.actions.setFocus("main")); await d.wait(200); const from = await row(); await d.page.keyboard.press("k"); await d.wait(200); const to = await row();
  expect("desktop: k moves the cursor line up one", [from.length, to.length, from[0] - to[0]], [1, 1, 1]); await d.shot("cursor"); await d.page.keyboard.press("G");
  const copy = await d.find("⧉ copy"); if (copy) await d.page.mouse.click(...copy); await d.wait(200); expect("desktop: a code block can be copied", [!!copy, (await d.text()).includes("✓ copied")], [true, true]); await d.shot("copied");
  expect("desktop: the files panel starts open", await d.ui("panelOpen")); const close = await d.ev(() => { const { term } = vaseo, r = document.querySelector("#term canvas").getBoundingClientRect(); for (let y = 3; y < term.rows; y++) { const x = term.buffer.active.getLine(y).translateToString().indexOf("›"); if (x >= 0) return [r.left + ((x + 0.5) * r.width) / term.cols, r.top + ((y + 0.5) * r.height) / term.rows]; } }); if (close) await d.page.mouse.click(...close); await d.wait(300); expect("desktop: its arrow closes it", await d.ui("panelOpen"), false); await d.shot("panel-closed");
  const cols = await d.ev(() => vaseo.term.cols); const box = await d.ev(() => { const r = document.querySelector("#term canvas").getBoundingClientRect(); return [r.right, r.top + r.height / 2]; }); await d.page.mouse.click(box[0] - 3, box[1]); await d.wait(300); expect("desktop: and the arrow at the edge opens it", [cols > 0, await d.ui("panelOpen")], [true, true]); }
{ const order = () => d.ev(() => vaseo.state.ui.getState().tabs["demo:w-checkout"].tabs), before = await order(); const from = await d.find("Validate the card"), to = await d.find("Add Amex", 14);
  const drag = async (a, b) => { await d.page.mouse.move(...a); await d.page.mouse.down(); await d.page.mouse.move(...b, { steps: 12 }); await d.wait(200); await d.shot("tab-drag"); await d.page.mouse.up(); await d.wait(200); };
  await drag(from, to); expect("desktop: a tab can be dragged past the next one", await order(), [before[1], before[0], ...before.slice(2)]);
  await drag(await d.find("Validate the card"), from); expect("desktop: and back", await order(), before); }
await htmlPage("desktop", d, (x, y) => d.page.mouse.click(x, y));
await links("desktop", d, (x, y) => d.page.mouse.click(x, y));
await images("desktop", d, (x, y) => d.page.mouse.click(x, y));
// ghostty-web by itself reads the screen once per row, and draws a frame after it is written to.
expect("desktop: what is written is on the canvas at once, from one read of the screen", await d.ev(() => {
  const { term } = vaseo, screen = term.wasmTerm, read = screen.getViewport; let reads = 0; screen.getViewport = function () { reads++; return read.call(this); };
  const pixel = () => [...document.querySelector("#term canvas").getContext("2d").getImageData(3, 3, 1, 1).data].slice(0, 3);
  term.write("\x1b7\x1b[1;1H\x1b[48;2;12;200;99m \x1b8"); delete screen.getViewport; return [reads, pixel()];
}), [1, [12, 200, 99]]);
await d.ev(() => vaseo.state.settings.actions.update({ theme: "github-light" })); await d.wait(300); await d.shot("light");
expect("desktop: a black cell is black, in a light theme too", await d.ev(() => { vaseo.term.write("\x1b7\x1b[1;1H\x1b[48;2;0;0;0m \x1b8"); return [...document.querySelector("#term canvas").getContext("2d").getImageData(3, 3, 1, 1).data].slice(0, 3); }), [0, 0, 0]);
await d.ev(() => vaseo.state.settings.actions.update({ theme: "catppuccin-mocha" })); await d.wait(300);
expect("desktop: no touch controls", await d.ev(() => document.body.classList.contains("touch")), false); expect("desktop: no page errors", d.errors, []);
async function t0(x) { return x.text(); }
await d.page.keyboard.press("Escape"); await d.wait(200); await d.ev(() => vaseo.state.ui.actions.setFocus("main")); await d.page.keyboard.press("?"); await d.wait(200); await d.page.keyboard.type("splt side"); await d.wait(300); expect("desktop: typing filters the shortcuts", [(await d.text()).includes("Split side by side"), (await d.text()).includes("Command palette")], [true, false]); await d.shot("shortcuts"); await d.page.keyboard.press("Escape"); await d.wait(200);
const spec = (...keys) => (async () => { for (const k of keys) await d.page.keyboard.press(k); await d.wait(300); })();
await spec("Space"); expect("desktop: Space shows the keys", (await d.text()).includes("waiting for a key")); await d.shot("space");
await spec("w", "v"); expect("desktop: Space w v splits", await d.ev(() => vaseo.state.ui.getState().layouts["demo:w-checkout"].root.type), "split");
await spec("3", "g", "t"); await spec("Control+w", "h"); await d.wait(200); await d.shot("split");
await spec("Space", "g", "d"); await spec("Enter"); await d.wait(300); await d.shot("diff"); expect("desktop: a diff opens in the focused split", !!(await d.ui("diffPath")));
await spec("Space", "Space"); await d.shot("jump"); await spec("Escape"); await spec("Space", "g", "w"); await d.wait(400); await d.shot("worktree"); expect("desktop: Space g w makes a worktree", (await d.text()).includes("new worktree")); await spec("Escape"); await spec("Space", "g", "p"); await d.shot("pr");
await d.ev(() => { vaseo.state.ui.actions.setFilePath("src/checkout/card-field.tsx"); vaseo.state.ui.actions.setFocus("main"); }); await d.wait(400); await spec("9", "G"); await spec("w", "w"); await spec("v", "e"); await d.shot("file"); await spec("y"); await d.shot("file-cursor");
expect("desktop: v, e and y copy a word in a file", [await d.ui("visual"), (await d.text()).includes("Copied 1 line")], [null, true]);
expect("desktop: still no page errors", d.errors, []);
await d.page.context().close();
await touch("folded", 382, 580, 1);
await touch("open-landscape", 951, 585, 2);
await touch("open-portrait", 669, 867, 2);
await browser.close(); server.kill();
console.log(failed ? `${failed} failed` : "all passed"); process.exit(failed ? 1 : 0);
