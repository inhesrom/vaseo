import { afterEach, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { demoState, HOST, seed, seedPanel } from "../scripts/demo-data";
import { AppRoot } from "../src/app-root";
import { isMarkdownPath, opener } from "../src/ui/explorer/rendered";

const DOC = `# Checkout **notes**\n\nHow a payment goes through.\n\n${Array.from({ length: 40 }, (_, i) => `- step ${i + 1}`).join("\n")}\n\n## Refunds\n\nSee [the guide](https://example.com).\n\n| Card | Days |\n| --- | --- |\n| Visa | 14 |\n`;
const PAGE = "<!doctype html><html><body><h1>Coverage</h1></body></html>";
const MD = "docs/checkout.md";
const HTML = "docs/coverage.html";
const KEY = `${HOST}:w-checkout`;

let close = () => {};
afterEach(() => close());

async function mount(width = 150) {
  const state = demoState({ theme: "catppuccin-mocha" });
  seed(state, { workspace: "w-checkout", agent: "a-checkout" });
  seedPanel(state);
  const { ui, store } = state;
  const hunks = [{ oldStart: 1, oldCount: 1, newStart: 1, newCount: 1, lines: [{ type: "add", content: "# Checkout **notes**" }] }];
  const changed = (path: string, more = {}) => ({ path, isNew: false, isDeleted: false, additions: 1, deletions: 0, hunks, ...more });
  store.actions.updateChanges(KEY, (c) => ({ ...c, files: [changed("src/a.ts"), changed(MD), changed(HTML), changed("old.md", { isDeleted: true })] }) as never);
  const base = (state.runtimes as unknown as { get: () => object }).get();
  const fetched: string[] = [];
  Object.assign(state.runtimes, { get: () => ({
    ...base,
    readFile: async (_: string, path: string) => ({ kind: "text", text: path === HTML ? PAGE : DOC, size: 100, truncated: false }),
    fileBytes: async (_: string, path: string) => (fetched.push(path), Promise.reject(new Error("no browser in a test"))),
  }) });
  const t = await testRender(<AppRoot state={state} />, { width, height: 40 });
  close = () => t.renderer.destroy();
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      await Bun.sleep(20);
      await t.renderOnce();
    }
  };
  const press = async (...keys: string[]) => {
    for (const k of keys) {
      if (k === "Enter") t.mockInput.pressEnter();
      else t.mockInput.pressKey(k);
      await settle();
    }
  };
  const click = async (id: string) => {
    const el = t.renderer.root.findDescendantById(id)!;
    await t.mockMouse.click(el.x + el.width - 2, el.y);
    await settle();
  };
  const hints = () => {
    const bar = t.renderer.root.findDescendantById("hint-bar")!;
    return t.captureCharFrame().split("\n")[bar.y]!;
  };
  const active = () => ui.getState().tabs[KEY]?.active;
  ui.actions.setFocus("main");
  await settle();
  return { ui, t, settle, press, click, hints, active, fetched, frame: () => t.captureCharFrame() };
}

test("which files are drawn, and what o does with a changed one", () => {
  expect(["README.md", "a/B.MARKDOWN", "x.mdx", "md", "a.md.ts"].map(isMarkdownPath)).toEqual([true, true, true, false, false]);
  expect([MD, HTML, "a.ts"].map((path) => opener({ path })?.title)).toEqual(["preview", "open in browser", undefined]);
  expect(opener({ path: MD, isDeleted: true })).toBeNull();
});

test("a Markdown file opens drawn, says how to see its source, and can be searched", async () => {
  const c = await mount();
  c.ui.actions.openFile(MD);
  await c.settle();
  expect(c.frame()).toContain("Checkout notes");
  expect(c.frame()).not.toContain("**notes**");
  expect(c.frame()).toContain("r source");
  expect(c.hints()).toContain("r preview or source");
  expect(c.frame()).not.toContain("Refunds"); // further down
  for (const [query, shown] of [["refunds", "Refunds"], ["visa", "Visa"]] as const) {
    await c.press("g", "g", "/", ...query, "Enter");
    expect(c.frame()).toContain(shown);
    expect(c.ui.getState().search?.at).toBe("1/1");
  }
  await c.press("g", "g", "r");
  expect(c.frame()).toContain("**notes**");
  expect(c.frame()).toContain("r preview");
  await c.click("toggle-page");
  expect(c.frame()).not.toContain("**notes**");
  c.ui.actions.openFile(MD, 3); // a line is a line of the source
  await c.settle();
  expect(c.frame()).toContain("**notes**");
});

test("a changed Markdown file is previewed from its diff and from the list, by key and by click", async () => {
  const c = await mount();
  const open = async () => {
    c.ui.actions.setDiffPath(MD);
    c.ui.actions.setFocus("main");
    await c.settle();
    expect(c.active()).toBe(`diff:${MD}`);
  };
  await open();
  expect(c.frame()).toContain("o preview");
  expect(c.hints()).toContain("o preview");
  for (const go of [() => c.press("o"), () => c.press("r"), () => c.click("open-changed")]) {
    await open();
    await go();
    expect(c.active()).toBe(`file:${MD}`);
    expect(c.frame()).toContain("How a payment goes through.");
    expect(c.frame()).not.toContain("**notes**");
  }
  await open();
  c.ui.actions.openPanel("changes");
  await c.settle();
  expect(c.frame()).not.toContain("o preview · m compare"); // a.ts
  await c.press("j");
  expect(c.frame()).toContain("⏎ diff · o preview");
  await c.press("o");
  expect([c.active(), c.ui.getState().focus]).toEqual([`file:${MD}`, "main"]);
});

test("a changed HTML file says that o opens it in a browser, and r shows it here", async () => {
  const c = await mount();
  c.ui.actions.setDiffPath(HTML);
  await c.settle();
  expect(c.frame()).toContain("o open ↗");
  expect(c.hints()).toMatch(/r page +o open in browser/);
  await c.press("o");
  expect(c.fetched).toEqual([HTML]);
  await c.press("r");
  expect(c.active()).toBe(`file:${HTML}`);
  expect(c.frame()).toContain("Coverage");
  expect(c.frame()).toContain("r source  o open ↗");
});

test("other and deleted files offer nothing to open", async () => {
  const c = await mount();
  for (const path of ["src/a.ts", "old.md"]) {
    c.ui.actions.setDiffPath(path);
    await c.settle();
    expect(c.frame()).not.toMatch(/o (preview|open)/);
    await c.press("o", "r");
    expect(c.active()).toBe(`diff:${path}`);
  }
});
