import { afterEach, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { AppRoot, createAppState } from "../src/app-root";
import { cursorLine } from "../src/keyboard/cursor";
import { nextKeys } from "../src/keyboard/dispatch";
import { keyLabel, matchKey } from "../src/keyboard/keys";
import { focusedMotions } from "../src/keyboard/motions";
import { cleanLines, moveVisual } from "../src/keyboard/visual";
import type { HostRuntime } from "../src/paseo/host-runtime";
import { toPrComments, repoOfPr } from "../src/paseo/changes";
import { emptyTimeline, hydrateTimeline } from "../src/paseo/timeline";
import { layoutOf } from "../src/stores/ui";
import { branchName } from "../src/ui/modals/NewWorktreeModal";
import * as L from "../src/ui/workspace/layout-model";

const now = new Date().toISOString();
const agent = (id: string, extra: object = {}) => ({ id, workspaceId: "w", title: `Agent ${id}`, status: "idle", provider: "claude", createdAt: now, updatedAt: now, ...extra });
let close = () => {};
afterEach(() => close());

async function mount(opts: { width?: number; height?: number; keymap?: Record<string, string[]>; runtime?: object } = {}) {
  const state = createAppState({ settings: { keymap: opts.keymap ?? {} } });
  const { store, ui } = state;
  store.actions.addHost({ id: "h", label: "Host", url: "ws://localhost/ws" });
  store.actions.setProjects("h", [{ projectId: "p", projectDisplayName: "proj", projectRootPath: "/repo", projectKind: "git" }] as never);
  store.actions.setWorkspaces("h", [{ id: "w", projectId: "p", title: "Workspace", workspaceKind: "worktree", workspaceDirectory: "/wt" }] as never);
  store.actions.setAgents("h", [agent("a"), agent("b")] as never);
  store.actions.setTerminals("h", [{ id: "t", workspaceId: "w", name: "Shell" }]);
  const entries = Array.from({ length: 12 }, (_, i) => [
    { seqStart: i * 2, seqEnd: i * 2, timestamp: now, item: { type: "user_message", text: `question ${i}` } },
    { seqStart: i * 2 + 1, seqEnd: i * 2 + 1, timestamp: now, item: { type: "assistant_message", text: `answer ${i} mentions ${i === 4 ? "Zebra" : "nothing"}` } },
  ]).flat();
  for (const id of ["a", "b"]) store.actions.updateTimeline(`h:${id}`, () => hydrateTimeline(emptyTimeline(), { epoch: "E", endCursor: { epoch: "E", seq: 30 }, entries } as never));
  ui.actions.selectWorkspace("h", "w");
  ui.actions.setFocus("main");
  const calls: unknown[][] = [];
  const log = (name: string, result?: unknown) => async (...args: unknown[]) => {
    calls.push([name, ...args]);
    return result;
  };
  const runtime = {
    openTimeline: () => () => {}, loadChanges: async () => {}, listDir: async () => {}, loadOlder: async () => {},
    mentionFiles: async () => ["src/index.ts", "README.md"],
    readFile: async () => ({ kind: "text", text: Array.from({ length: 60 }, (_, i) => `  row ${i + 1}`).join("\n"), size: 1, truncated: false }),
    attachTerminal: async () => ({ write: () => {}, resize: () => {} }),
    createTerminal: async (workspaceId: string, ...rest: unknown[]) => {
      calls.push(["createTerminal", workspaceId, ...rest]);
      store.actions.addTerminal("h", { id: "new", workspaceId, name: "new" });
      return "new";
    },
    cancel: log("cancel"),
    archiveWorkspace: log("archiveWorkspace", {}),
    ...opts.runtime,
  };
  state.runtimes.get = () => runtime as unknown as HostRuntime;
  const t = await testRender(<AppRoot state={state} onQuit={() => calls.push(["quit"])} />, { width: opts.width ?? 140, height: opts.height ?? 30 });
  close = () => t.renderer.destroy();
  const settle = async () => {
    await Bun.sleep(20);
    await t.renderOnce();
  };
  const keys = async (...list: string[]) => {
    for (const k of list) {
      if (k === "Enter") t.mockInput.pressEnter();
      else if (k === "Esc") {
        t.mockInput.pressEscape();
        await Bun.sleep(60); // a lone Esc waits to see whether more follows
      } else if (k.startsWith("^")) t.mockInput.pressKey(k.slice(1), { ctrl: true });
      else t.mockInput.pressKey(k);
    }
    await settle();
  };
  await settle();
  await settle();
  const layout = () => layoutOf(ui.getState(), "h:w");
  return { state, ui, t, keys, settle, layout, calls, frame: () => t.captureCharFrame(), active: () => ui.getState().tabs["h:w"]!.active };
}

test("sequences match in order, and labels read like you press them", () => {
  const k = (name: string, extra = {}) => ({ name, ctrl: false, meta: false, shift: false, sequence: name, ...extra });
  expect(matchKey(k("space", { sequence: " " }), "space")).toBe(true);
  expect(matchKey(k("+"), "+")).toBe(true);
  expect(matchKey(k("g"), "g t")).toBe(false);
  expect([keyLabel("space w v"), keyLabel("ctrl+w ctrl+w"), keyLabel("g T")]).toEqual(["Space w v", "^W ^W", "g T"]);
});

test("Space shows what comes next, and Esc cancels", async () => {
  const { ui, keys, frame, layout } = await mount();
  await keys(" ");
  expect(frame()).toContain("waiting for a key");
  expect(frame()).toContain("windows");
  expect(frame()).toContain("SPACE");
  expect(nextKeys(["space", "g"]).map((x) => x.key)).toContain("w");
  await keys("Esc");
  expect(frame()).not.toContain("waiting for a key");
  await keys(" ", "w", "Q"); // nothing there: cancelled, and Q does nothing else
  expect(ui.getState().pendingKeys).toEqual([]);
  expect(L.leaves(layout().root)).toHaveLength(1);
});

test("splits from the keyboard: open, move, resize, close", async () => {
  const { keys, layout, ui } = await mount();
  await keys(" ", "w", "v");
  expect(L.leaves(layout().root).map((x) => x.id)).toEqual(["l0", "l1"]);
  await keys("^w", "h");
  expect(layout().focus).toBe("l0");
  await keys("^w", "h");
  expect(ui.getState().focus).toBe("sidebar");
  await keys(" ", "w", "l");
  expect([ui.getState().focus, layout().focus]).toEqual(["main", "l0"]);
  const ratio = () => (layout().root as L.Split).ratio;
  await keys("3", " ", "w", ">");
  expect(ratio()).toBeCloseTo(0.65);
  await keys(" ", "w", "=");
  expect(ratio()).toBeCloseTo(0.5);
  await keys(" ", "z");
  expect(layout().zoom).toBe(true);
  await keys(" ", "w", "o");
  expect(L.leaves(layout().root)).toHaveLength(1);
});

test("gt, gT and 3gt change tabs", async () => {
  const { keys, active, ui } = await mount();
  ui.actions.updateTabs("h:w", (s) => ({ ...s, active: "a" }));
  await keys("g", "t");
  expect(active()).toBe("b");
  await keys("3", "g", "t");
  expect(active()).toBe("term:t");
  await keys("g", "T");
  expect(active()).toBe("b");
});

test("typing in the message box never triggers a sequence", async () => {
  const { keys, frame, ui } = await mount();
  await keys("i");
  await keys(" ", "w", "v", "g", "t", "5", "j");
  expect(ui.getState().focus).toBe("composer");
  expect(frame()).toContain("wvgt5j");
  expect(frame()).toContain("INSERT");
});

test("Esc leaves a running agent alone; Space a x stops it", async () => {
  const { state, keys, calls } = await mount();
  state.store.actions.setAgents("h", [agent("a", { status: "running" })] as never);
  await keys("Esc", "Esc");
  expect(calls.filter(([n]) => n === "cancel")).toEqual([]);
  await keys(" ", "a", "x");
  expect(calls.filter(([n]) => n === "cancel")).toEqual([["cancel", "a"]]);
});

test("counts, gg, G and 20G in a file", async () => {
  const { keys, frame, ui } = await mount();
  ui.actions.setFilePath("src/index.ts");
  await keys();
  await keys("G");
  expect(frame()).toContain("row 60");
  await keys("g", "g");
  expect(frame()).toContain("row 1 ");
  const line = () => cursorLine(focusedMotions(ui.getState()))! + 1;
  await keys("1", "0", "j");
  expect(line()).toBe(11);
  await keys("4", "0", "G");
  expect(line()).toBe(40);
  expect(frame()).toContain("row 40 ");
});

test("Visual mode copies whole lines, longer than the screen, without line numbers", async () => {
  const { keys, frame, ui, t } = await mount({ height: 20 });
  const copied: string[] = [];
  t.renderer.copyToClipboardOSC52 = ((text: string) => !!copied.push(text)) as never;
  ui.actions.setFilePath("src/index.ts");
  await keys();
  await keys("G", "V");
  expect(frame()).toContain("VISUAL");
  await keys("g", "g");
  await keys();
  await keys("y");
  for (let i = 0; i < 40 && !copied.length; i++) await keys();
  expect(copied[0]!.split("\n")).toEqual(Array.from({ length: 60 }, (_, i) => `  row ${i + 1}`));
  expect(ui.getState().visual).toBeNull();
});

test("a selection moves like a cursor, and copied text loses its decoration", () => {
  const size = { lines: 100, rows: 20 };
  const v = { anchor: 50, cursor: 50 };
  const k = (name: string, extra = {}) => ({ name, ctrl: false, shift: false, ...extra });
  expect(moveVisual(v, k("k"), size)).toEqual({ anchor: 50, cursor: 49 });
  expect(moveVisual(v, k("d", { ctrl: true }), size)).toEqual({ anchor: 50, cursor: 60 });
  expect(moveVisual({ anchor: 5, cursor: 1 }, k("o"), size)).toEqual({ anchor: 1, cursor: 5 });
  expect(moveVisual(v, k("z"), size)).toBeNull();
  expect(cleanLines(["", "┃  first", "┃    second  ", "", "  "])).toBe("first\n  second");
});

test("/ finds text in a conversation, n goes on, Esc stops searching", async () => {
  const { keys, frame, ui, t } = await mount({ height: 16 });
  expect(frame()).not.toContain("Zebra");
  await keys("/");
  await t.mockInput.typeText("zebra");
  await keys("Enter");
  await keys();
  expect(frame()).toContain("Zebra");
  expect(ui.getState().search).toEqual({ query: "zebra", at: "1/1" });
  await keys("n");
  expect(ui.getState().modal).toBeNull(); // not "new agent" while searching
  await keys("Esc");
  expect(ui.getState().search).toBeNull();
});

test("the command line runs vim's commands and any action by name", async () => {
  const { keys, layout, ui, t, state, calls } = await mount();
  const line = async (text: string) => {
    await keys(":");
    await t.mockInput.typeText(text);
    await keys("Enter");
  };
  await line("vs");
  expect(L.leaves(layout().root)).toHaveLength(2);
  await line("theme gruvbox-d");
  expect(state.settings.getState().settings.theme).toBe("gruvbox-dark");
  await line("e src/index.ts");
  expect(ui.getState().filePath).toBe("src/index.ts");
  await line("hosts.open");
  expect(ui.getState().modal).toEqual({ kind: "hosts" });
  await keys("Esc");
  await line("nonsense");
  expect(ui.getState().toasts.at(-1)!.text).toBe("Not a command: nonsense");
  await line("qa");
  expect(calls).toContainEqual(["quit"]);
});

test("searching files passes the text as an argument, never as shell code", async () => {
  const { keys, calls, t, active } = await mount();
  await keys(" ", "s", "g");
  await t.mockInput.typeText("$(rm -rf /); `x`");
  await keys("Enter");
  await keys();
  const [, workspace, command, args] = calls.find(([n]) => n === "createTerminal") as [string, string, string, string[]];
  expect([workspace, command, args[0], args[3]]).toEqual(["w", "sh", "-c", "$(rm -rf /); `x`"]);
  expect(args[1]).not.toContain("rm -rf");
  expect(active()).toBe("term:new");
});

test("Space Space jumps to an agent, a terminal or a file", async () => {
  const { keys, t, active } = await mount();
  await keys(" ", " ");
  await keys();
  await t.mockInput.typeText("readme");
  await keys("Enter");
  expect(active()).toBe("file:README.md");
  await keys(" ", " ");
  await t.mockInput.typeText("shell");
  await keys("Enter");
  expect(active()).toBe("term:t");
});

test("keys can be changed, sequences included", async () => {
  const { keys, layout } = await mount({ keymap: { "win.vsplit": ["space |"] } });
  await keys(" ", "|");
  expect(L.leaves(layout().root)).toHaveLength(2);
  await keys(" ", "w", "v");
  expect(L.leaves(layout().root)).toHaveLength(2);
});

test("archiving a worktree with unsaved work asks again, and never forces", async () => {
  const { ui, keys, calls, frame } = await mount({ runtime: { archiveRisk: async () => "uncommitted changes" } });
  ui.actions.openModal({ kind: "confirm", title: "Archive?", body: "", confirmLabel: "Archive", action: "workspace.archive", payload: { hostId: "h", workspaceId: "w" } });
  await keys();
  await keys("Enter");
  await keys();
  expect(frame()).toContain("Unsaved work here");
  expect(frame().replace(/\s+/g, " ")).toContain("uncommitted changes");
  expect(calls.filter(([n]) => n === "archiveWorkspace")).toEqual([]);
  await keys("Enter");
  await keys();
  expect(calls.filter(([n]) => n === "archiveWorkspace")).toEqual([["archiveWorkspace", "w"]]);
});

test("the worktree form cuts a branch from the chosen base and starts an agent only with a message", async () => {
  const made: unknown[] = [];
  const { keys, t, ui } = await mount({
    runtime: {
      providers: async () => ({ entries: [] }),
      branches: async () => ({ branches: ["main", "dev"], default: "main" }),
      createWorktree: async (input: unknown) => {
        made.push(input);
        return { workspaceId: "w" };
      },
    },
  });
  await keys(" ", "g", "w");
  await keys();
  await t.mockInput.typeText("fix: my thing");
  await keys("Enter");
  await keys();
  expect(made).toEqual([{ projectId: "p", cwd: "/repo", base: "main", branch: "fix-my-thing", message: undefined }]);
  expect(ui.getState().modal).toBeNull();
  expect([branchName("  a b..c.lock"), branchName("feat/x"), branchName("///")]).toEqual(["a-b.c", "feat/x", ""]);
});

test("pull request comments: oldest first, empty reviews dropped, places and verdicts kept", () => {
  const items = [
    { id: "2", kind: "comment", author: "x", body: "here", createdAt: 20, location: { path: "a.ts", line: 3, isResolved: true } },
    { id: "1", kind: "review", author: "y", body: "", reviewState: "approved", createdAt: 10 },
    { id: "0", kind: "review", author: "z", body: " ", reviewState: "commented", createdAt: 5 },
  ];
  expect(toPrComments(items)).toEqual([
    { id: "1", author: "y", body: "", at: 10, verdict: "approved" },
    { id: "2", author: "x", body: "here", at: 20, where: "a.ts:3", resolved: true },
  ]);
  expect(repoOfPr("https://github.com/inhesrom/vaseo/pull/12")).toEqual({ repoOwner: "inhesrom", repoName: "vaseo" });
  expect(repoOfPr("https://gitlab.com/g/sub/p/-/merge_requests/3")).toEqual({ repoOwner: "g/sub", repoName: "p" });
  expect(repoOfPr("nope")).toBeNull();
});
