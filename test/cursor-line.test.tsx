import { afterEach, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { AppRoot, createAppState } from "../src/app-root";
import { cursorLine, lastLine } from "../src/keyboard/cursor";
import { focusedMotions } from "../src/keyboard/motions";
import { cleanLines } from "../src/keyboard/visual";
import type { HostRuntime } from "../src/paseo/host-runtime";
import { emptyTimeline, hydrateTimeline } from "../src/paseo/timeline";
import { filterKeys } from "../src/ui/modals/simple";

const now = new Date().toISOString();
const GREEN = [166, 227, 161];
let close = () => {};
afterEach(() => close());

async function mount(items: object[], height = 24) {
  const state = createAppState();
  const { store, ui } = state;
  store.actions.addHost({ id: "h", label: "Host", url: "ws://localhost/ws" });
  store.actions.setConnection("h", { status: "connected" }); // no spinner, so frames compare
  store.actions.setWorkspaces("h", [{ id: "w", title: "Workspace" }] as never);
  store.actions.setAgents("h", ["a", "b"].map((id) => ({ id, workspaceId: "w", title: `Agent ${id}`, status: "idle", provider: "claude", createdAt: now, updatedAt: now })) as never);
  const show = (id: string, list: object[]) =>
    store.actions.updateTimeline(`h:${id}`, () => hydrateTimeline(emptyTimeline(), { epoch: "E", endCursor: { epoch: "E", seq: 99 }, entries: list.map((item, i) => ({ seqStart: i, seqEnd: i, timestamp: now, item })) } as never));
  /** New messages at the end, as they come in from the daemon. */
  const append = (list: object[]) =>
    store.actions.updateTimeline("h:a", (tl) => ({ ...tl, entries: [...tl.entries, ...list.map((item, i) => ({ key: `new-${tl.entries.length + i}`, timestamp: now, item }))] as never }));
  show("a", items);
  show("b", items.slice(0, 1));
  ui.actions.selectWorkspace("h", "w");
  ui.actions.updateTabs("h:w", (s) => ({ ...s, tabs: ["a", "b"], active: "a" }));
  ui.actions.setFocus("main");
  const file = Array.from({ length: 60 }, (_, i) => `code ${i + 1}`).join("\n");
  state.runtimes.get = () => ({
    openTimeline: () => () => {}, loadChanges: async () => {}, loadOlder: async () => {}, send: async () => {},
    readFile: async () => ({ kind: "text", text: file, size: 1, truncated: false }),
  }) as unknown as HostRuntime;
  const t = await testRender(<AppRoot state={state} />, { width: 110, height });
  close = () => t.renderer.destroy();
  const copied: string[] = [];
  t.renderer.copyToClipboardOSC52 = ((text: string) => !!copied.push(text)) as never;
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await Bun.sleep(20);
      await t.renderOnce();
    }
  };
  const keys = async (...list: string[]) => {
    for (const k of list) {
      if (k === "Esc") t.mockInput.pressEscape();
      else if (k === "Backspace") t.mockInput.pressBackspace();
      else if (k.startsWith("^")) t.mockInput.pressKey(k.slice(1), { ctrl: true });
      else t.mockInput.pressKey(k);
      await Bun.sleep(k === "Esc" ? 60 : 5);
    }
    await settle();
  };
  /** Screen rows with a solid green cell, and the text from there on. */
  const marked = () =>
    t.captureSpans().lines.flatMap((l, y) => {
      const at = l.spans.findIndex((s) => s.width === 1 && s.bg.toInts().slice(0, 3).join() === GREEN.join());
      return at < 0 ? [] : [{ y, text: l.spans.slice(at).map((s) => s.text).join("") }];
    });
  const cursor = () => {
    const all = marked();
    expect(all).toHaveLength(1);
    return all[0]!.text;
  };
  await settle();
  return { state, ui, t, keys, settle, append, marked, cursor, copied, view: () => focusedMotions(ui.getState()), frame: () => t.captureCharFrame() };
}
const talk = (n: number) => Array.from({ length: n }, (_, i) => [{ type: "user_message", text: `question ${i}.` }, { type: "assistant_message", text: `answer ${i}.` }]).flat();

test("the cursor starts on the last line, and j and k move it before the view scrolls", async () => {
  const { keys, cursor, frame, marked, ui } = await mount(talk(12));
  expect(cursor()).toStartWith("answer 11.");
  const before = frame();
  await keys("k", "k", "k");
  expect(cursor()).toStartWith("question 11.");
  expect(frame()).toBe(before);
  await keys("j", "j", "j");
  expect(cursor()).toStartWith("answer 11.");
  await keys("4", "0", "k");
  expect(frame()).not.toBe(before);
  expect(marked()).toHaveLength(1);
  await keys("g", "g");
  await keys("j");
  expect(cursor()).toStartWith("question 0.");
  await keys("G");
  expect(cursor()).toStartWith("answer 11.");
  ui.actions.setFocus("composer"); // Insert mode has a cursor of its own
  await keys();
  expect(marked()).toEqual([]);
});

test("a growing conversation keeps the cursor on the last line, but not once you moved up", async () => {
  const { keys, cursor, settle, append, t, frame } = await mount(talk(12));
  append(talk(14).slice(24));
  await settle();
  expect(cursor()).toStartWith("answer 13.");
  await keys("k", "k", "k");
  const before = frame();
  append(talk(20).slice(28));
  await settle();
  expect(cursor()).toStartWith("question 13.");
  expect(frame().split("\n").findIndex((l) => l.includes("question 13."))).toBe(before.split("\n").findIndex((l) => l.includes("question 13.")));
  // Back to the end with the wheel: it follows again.
  for (let i = 0; i < 60; i++) await t.mockMouse.scroll(70, 8, "down");
  await settle();
  expect(cursor()).toStartWith("answer 19.");
  append(talk(22).slice(40));
  await settle();
  expect(cursor()).toStartWith("answer 21.");
});

test("sending a message goes back to the end", async () => {
  const { keys, cursor, append, settle, t, ui } = await mount(talk(12));
  await keys("9", "k");
  ui.actions.setFocus("composer");
  await settle();
  await t.mockInput.typeText("next");
  t.mockInput.pressEnter();
  await settle();
  append([{ type: "user_message", text: "next" }, { type: "assistant_message", text: "a new answer" }]);
  await keys("Esc");
  expect(cursor()).toStartWith("a new answer");
});

test("the wheel takes the cursor along, and moving between messages lands on them", async () => {
  const { keys, cursor, t, settle } = await mount(talk(12));
  for (let i = 0; i < 25; i++) await t.mockMouse.scroll(70, 8, "up");
  await settle();
  cursor(); // still on screen
  await keys("G", "{", "{");
  expect(cursor()).toStartWith("question 10.");
  await keys("}");
  expect(cursor()).toStartWith("question 11.");
});

test("each conversation has its own cursor, and a short one is not left below its text", async () => {
  const { keys, cursor, ui, settle, view } = await mount(talk(12));
  await keys("g", "g");
  ui.actions.updateTabs("h:w", (s) => ({ ...s, active: "b" }));
  await settle();
  expect(cursorLine(view())).toBe(lastLine(view()));
  await keys("k");
  expect(cursor()).toStartWith("question 0.");
});

test("in a file, a count and 20G go to that line, without covering the text", async () => {
  const { keys, cursor, ui, settle } = await mount(talk(1));
  ui.actions.setFilePath("a.ts");
  await settle();
  expect(cursor()).toStartWith("code 1 ");
  await keys("2", "0", "G");
  expect(cursor()).toStartWith("code 20 ");
  await keys("5", "j");
  expect(cursor()).toStartWith("code 25 ");
  await keys("v");
  await keys("j", "y");
  await settle();
  expect(cursor()).toStartWith("code 25 ");
});

test("the button on a code block copies it as written", async () => {
  const long = `curl -fsSL ${"https://example.com/a/very/long/path/".repeat(4)} \\\n  | sh`;
  const { copied, frame, t, settle, ui } = await mount([{ type: "assistant_message", text: `Run:\n\n\`\`\`sh\n${long}\n\`\`\`\n\n- in a list:\n\n  \`\`\`\n  no language\n  \`\`\`` }], 30);
  const at = (nth: number) => {
    const y = frame().split("\n").flatMap((l, i) => (l.includes("⧉ copy") ? [i] : []))[nth]!;
    return [frame().split("\n")[y]!.indexOf("⧉ copy") + 3, y] as const;
  };
  expect(frame().split("\n")[at(0)[1]]).toMatch(/sh .*⧉ copy/);
  await t.mockMouse.click(...at(0));
  await settle();
  expect(copied).toEqual([long]);
  expect(frame()).toContain("✓ copied");
  expect(ui.getState().toasts.at(-1)!.text).toContain("Copied 2 lines");
  await t.mockMouse.click(...at(0)); // the first one says "copied" now
  await settle();
  expect(copied.at(-1)).toBe("no language");
  expect(cleanLines(["  sh          ⧉ copy", "  ls"])).toBe("sh\nls");
});

test("the key popup and dialogs are not drawn over, and links on the cursor line still work", async () => {
  const { keys, marked, ui, t, frame } = await mount([...talk(12), { type: "assistant_message", text: "See [the guide](https://docs.example/guide)." }]);
  expect(marked()[0]!.text).toStartWith("See the guide");
  const y = marked()[0]!.y;
  expect(t.renderer.getLinkAt(frame().split("\n")[y]!.indexOf("guide"), y)).toBe("https://docs.example/guide");
  await keys(" ");
  expect(frame()).toContain("waiting for a key");
  expect(marked()).toEqual([]); // the last line is under the popup
  await keys("Esc");
  expect(marked()).toHaveLength(1);
  ui.actions.openModal({ kind: "help" });
  await keys();
  expect(marked()).toEqual([]);
});

test("typing in the shortcuts dialog filters it", async () => {
  const { keys, frame, t, ui } = await mount(talk(1), 40);
  await keys("?");
  expect(frame()).toContain("Keyboard shortcuts");
  await t.mockInput.typeText("spl side");
  await keys();
  expect(frame()).toContain("Split side by side");
  expect(frame()).not.toContain("Command palette");
  await keys(..."xxqj?".split(""));
  expect(frame()).toContain("No matches");
  expect(ui.getState().modal?.kind).toBe("help");
  await keys(...Array.from({ length: 13 }, () => "Backspace"));
  expect(frame()).toContain("Command palette");
  await keys("Esc");
  expect(ui.getState().modal).toBeNull();
});

test("shortcuts are found by loose title, by key and by group, best first", () => {
  const rows = [
    { group: "Tabs", keys: "Space x", title: "Close tab" },
    { group: "Windows", keys: "Space w c  ^W c", title: "Close this split" },
    { group: "Hosts", keys: "H", title: "Edit hosts…" },
  ];
  const found = (q: string) => filterKeys(rows, q).map((r) => r.title);
  expect(found("close")).toEqual(["Close tab", "Close this split"]);
  expect(found("clsplt")).toEqual(["Close this split"]);
  expect(found("^w")).toEqual(["Close this split"]);
  expect(found("windows")).toEqual(["Close this split"]);
  expect(found("split close")).toEqual(["Close this split"]);
  expect(found("zzz")).toEqual([]);
});
