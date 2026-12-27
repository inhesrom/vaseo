import { expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { demoState, HOST, seed } from "../scripts/demo-data";
import { showPage } from "../src/platform/native";
import { AppRoot } from "../src/app-root";
import { besidePage, htmlToMarkdown, isHtmlPath } from "../src/ui/explorer/html";

const PAGE = `<!doctype html><html><head><title>t</title><style>p{color:red}</style><script>alert("script")</script></head><body>
<h1>Weekly <em>report</em></h1><p>Hello&nbsp;&amp; <b>welcome</b></p><ul><li>One</li><li>Two</li></ul>
<table><tr><th>Name</th><th>N</th></tr><tr><td>carts</td><td>12</td></tr></table><button>Go</button></body></html>`;

test("html becomes the document it describes, without scripts, styles and controls", () => {
  const md = htmlToMarkdown(PAGE);
  expect(md).toContain("# Weekly _report_");
  expect(md).toContain("- One\n- Two");
  expect(md).toMatch(/\| carts \| 12 +\|/);
  for (const gone of ["alert", "color:red", "Go", "<"]) expect(md).not.toContain(gone);
  expect(htmlToMarkdown('<body><div id="root"></div><script src="app.js"></script></body>')).toBe("");
  // Nesting that would take the translator minutes falls back to the source; long lists do not.
  const from = performance.now();
  expect(htmlToMarkdown("<div>".repeat(50_000))).toBeNull();
  expect(performance.now() - from).toBeLessThan(500);
  expect(htmlToMarkdown("<ul>" + "<li>row".repeat(2_000) + "</ul>")).toContain("- row");
  expect(["a.html", "docs/B.HTM", "x.xhtml", "a.html.ts", "html"].map(isHtmlPath)).toEqual([true, true, true, false, false]);
  expect([besidePage("docs/a.html", "img/x.png"), besidePage("a.html", "x.png"), besidePage("docs/a.html", "https://x.dev/y.png")]).toEqual(["docs/img/x.png", "x.png", "https://x.dev/y.png"]);
});

test("a page that is not on this machine after all is opened as a copy", async () => {
  let read = 0;
  const spawn = Bun.spawn;
  const opened: string[] = [];
  Bun.spawn = ((cmd: string[]) => void opened.push(cmd.at(-1)!)) as never;
  try {
    const copy = async () => (read++, new TextEncoder().encode(PAGE));
    expect(await showPage(import.meta.path, copy)).toBe(true);
    expect([opened[0], read]).toEqual([import.meta.path, 0]);
    expect(await showPage("/nowhere/at/all.html", copy)).toBe(true);
    expect(read).toBe(1);
    expect(await Bun.file(opened[1]!).text()).toBe(PAGE);
  } finally {
    Bun.spawn = spawn;
  }
});

test("an HTML file opens as a page; r shows its source, and a link to a line does too", async () => {
  const state = demoState({ theme: "catppuccin-mocha" });
  seed(state, { workspace: "w-checkout", agent: "a-checkout" });
  const base = (state.runtimes as unknown as { get: () => object }).get();
  Object.assign(state.runtimes, { get: () => ({ ...base, readFile: async () => ({ kind: "text", text: PAGE, size: PAGE.length, truncated: false }) }) });
  const t = await testRender(<AppRoot state={state} />, { width: 130, height: 36 });
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await Bun.sleep(25);
      await t.renderOnce();
    }
  };
  try {
    state.ui.actions.openFile("docs/report.html");
    state.ui.actions.setFocus("main");
    await settle();
    const frame = t.captureCharFrame();
    if (process.env.SHOW) console.log(frame);
    expect(frame).toContain("Weekly report");
    expect(frame).toContain("carts");
    expect(frame).not.toContain("<h1>");
    expect(frame).toContain("o open in browser");
    t.mockInput.pressKey("r");
    await settle();
    expect(t.captureCharFrame()).toContain("<h1>");
    t.mockInput.pressKey("r");
    await settle();
    expect(t.captureCharFrame()).not.toContain("<h1>");
    state.ui.actions.openFile("docs/report.html", 2);
    await settle();
    expect(t.captureCharFrame()).toContain("<h1>");
    expect(state.store.getState().hosts[HOST]).toBeDefined();
  } finally {
    t.renderer.destroy();
  }
});
