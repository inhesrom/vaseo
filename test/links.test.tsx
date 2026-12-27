import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { AppRoot, createAppState } from "../src/app-root";
import { cursorLine } from "../src/keyboard/cursor";
import { focusedMotions } from "../src/keyboard/motions";
import type { HostRuntime } from "../src/paseo/host-runtime";
import { emptyTimeline, hydrateTimeline } from "../src/paseo/timeline";
import { timelineKey } from "../src/stores/session";
import { findUrls, urlAtColumn } from "../src/ui/links";
import { parseFileLink, pathInWorkspace } from "../src/util/file-link";

const LONG = "https://example.com/reports/2026/december/a-rather-long-name/that-has-to-wrap/index.html?tab=all&page=2#totals";
const at = new Date().toISOString();

let opened: string[] = [];
let spawn: ReturnType<typeof spyOn>;
beforeEach(() => {
  opened = [];
  spawn = spyOn(Bun, "spawn").mockImplementation(((cmd: string[]) => void (/^http/.test(cmd.at(-1)!) && opened.push(cmd.at(-1)!))) as never);
});
afterEach(() => spawn.mockRestore());

/** A conversation in the whole app, and clicks on what it shows. */
async function mount(items: object[], width = 120) {
  const state = createAppState();
  const { store, ui } = state;
  store.actions.addHost({ id: "h", label: "Host", url: "ws://localhost/ws" });
  store.actions.setWorkspaces("h", [{ id: "w", title: "Workspace", workspaceDirectory: "/repo" }] as never);
  store.actions.setAgents("h", [{ id: "a", workspaceId: "w", title: "Agent a", status: "idle", provider: "claude", createdAt: at, updatedAt: at }] as never);
  store.actions.updateTimeline(timelineKey("h", "a"), () => hydrateTimeline(emptyTimeline(), { epoch: "E", endCursor: { epoch: "E", seq: 9 }, entries: items.map((item) => ({ item })) } as never));
  ui.actions.selectWorkspace("h", "w");
  ui.actions.setFocus("main");
  state.runtimes.get = () => ({ openTimeline: () => () => {}, loadChanges: async () => {},
    readFile: async () => ({ kind: "text", text: Array.from({ length: 90 }, (_, i) => `row ${i + 1}`).join("\n"), size: 1, truncated: false }) }) as unknown as HostRuntime;
  const t = await testRender(<AppRoot state={state} />, { width, height: 40 });
  const settle = async () => {
    await Bun.sleep(30);
    await t.renderOnce();
  };
  await settle();
  await settle();
  const find = (text: string) => {
    const lines = t.captureCharFrame().split("\n");
    const y = lines.findIndex((l) => l.includes(text));
    expect([text, y >= 0]).toEqual([text, true]);
    return { x: lines[y]!.indexOf(text) + 1, y };
  };
  return {
    ui, t, settle, find,
    click: async (text: string) => {
      const { x, y } = find(text);
      await t.mockMouse.click(x, y);
      await settle();
    },
  };
}
const answer = (text: string) => ({ type: "assistant_message", text });

test("a click opens an answer's links: labels, bare addresses, code and tables", async () => {
  const c = await mount([answer([
    "Read [the guide](https://docs.example/guide) or https://bare.example/x.",
    "- **https://bold.example/** and `https://code.example/y`",
    "| Name | Where |\n| --- | --- |\n| [cell label](https://cell.example/) | https://cell.example/bare |",
    "```\ncurl https://block.example/z\n```",
  ].join("\n\n"))]);
  try {
    for (const [text, url] of [
      ["the guide", "https://docs.example/guide"],
      ["https://bare.example/x", "https://bare.example/x"],
      ["https://bold.example/", "https://bold.example/"],
      ["https://code.example/y", "https://code.example/y"],
      ["cell label", "https://cell.example/"],
      ["https://cell.example/bare", "https://cell.example/bare"],
      ["https://block.example/z", "https://block.example/z"],
    ] as const) {
      opened = [];
      await c.click(text);
      expect([text, opened]).toEqual([text, [url]]);
    }
    opened = [];
    await c.click("Read");
    await c.click("curl");
    expect(opened).toEqual([]);
  } finally {
    c.t.renderer.destroy();
  }
});

test("a click on a link to a workspace file opens it in a tab, at its line", async () => {
  const c = await mount([answer([
    "[relative](src/deep/a.ts:40)", "[absolute](/repo/src/b%20c.ts#L7-L9)", "[file address](file:///repo/README.md)", "[outside](/etc/passwd)", "[mail](mailto:a@b.dev)",
  ].join("\n\n"))]);
  const { ui } = c;
  try {
    for (const [text, path, line] of [["relative", "src/deep/a.ts", 40], ["absolute", "src/b c.ts", 7], ["file address", "README.md", 1]] as const) {
      await c.click(text);
      await c.settle();
      expect(ui.getState()).toMatchObject({ filePath: path, focus: "main", fileLine: null });
      expect([text, cursorLine(focusedMotions(ui.getState()))]).toEqual([text, line - 1]);
      ui.actions.setFilePath(null);
      await c.settle();
    }
    await c.click("outside");
    expect(ui.getState().toasts.at(-1)!.text).toBe("Not in this workspace: /etc/passwd");
    await c.click("mail");
    expect([ui.getState().filePath, opened]).toEqual([null, []]);
  } finally {
    c.t.renderer.destroy();
  }
});

test("which file a link names", () => {
  expect(parseFileLink("src/a.ts:12:3")).toEqual({ path: "src/a.ts", line: 12 });
  expect(parseFileLink("a%20b.md#L4C2")).toEqual({ path: "a b.md", line: 4 });
  expect(parseFileLink("docs/x.md#some-heading")).toEqual({ path: "docs/x.md" });
  expect(parseFileLink("100%.txt")).toEqual({ path: "100%.txt" });
  for (const other of ["#heading", "mailto:a@b.dev", "javascript:alert(1)", "//host/x", "file://server/x", "https://a.dev/x.ts:3"]) expect(parseFileLink(other)).toBeNull();
  expect(pathInWorkspace("../lib/b.ts", "/repo", "/repo/app")).toBe("lib/b.ts");
  expect(pathInWorkspace("../../x", "/repo", "/repo/app")).toBeNull();
  expect(pathInWorkspace("/repo-two/x", "/repo", null)).toBeNull();
  expect(pathInWorkspace("./a.ts", "/repo/", undefined)).toBe("a.ts");
});

test("an address that wraps opens whole from every row, in an answer and in your own message", async () => {
  for (const item of [answer(`See ${LONG} for more`), { type: "user_message", text: `See ${LONG} for more` }]) {
    const c = await mount([item], 80);
    try {
      expect(c.t.captureCharFrame()).not.toContain(LONG);
      await c.click("https://example");
      await c.click("totals");
      expect(opened).toEqual([LONG, LONG]);
      await c.click("more");
      expect(opened).toHaveLength(2);
    } finally {
      c.t.renderer.destroy();
    }
    opened = [];
  }
});

test("dragging over a link selects it instead of opening it", async () => {
  const c = await mount([answer("Go to https://bare.example/x now")]);
  try {
    const { x, y } = c.find("https://bare.example/x");
    await c.t.mockMouse.drag(x, y, x + 8, y);
    await c.settle();
    expect(opened).toEqual([]);
  } finally {
    c.t.renderer.destroy();
  }
});

test("addresses are cut from the sentence around them", () => {
  const urls = (s: string) => findUrls(s).map((u) => u.url);
  expect(urls("(see https://a.dev/x), or https://b.dev/wiki/A_(b).")).toEqual(["https://a.dev/x", "https://b.dev/wiki/A_(b)"]);
  expect(urls("**https://a.dev/** <https://b.dev> \"https://c.dev/?q=1\"!")).toEqual(["https://a.dev/", "https://b.dev", "https://c.dev/?q=1"]);
  expect(urls("https://cut.dev/some… https:// ftp://no.dev javascript:alert(1)")).toEqual([]);
  expect(urls("http://localhost:8099/ and https://mac.ts.net:8444/")).toEqual(["http://localhost:8099/", "https://mac.ts.net:8444/"]);
  // Wide characters take two columns each.
  expect(urlAtColumn("日本 https://a.dev", 5)).toBe("https://a.dev");
  expect(urlAtColumn("日本 https://a.dev", 4)).toBeUndefined();
});
