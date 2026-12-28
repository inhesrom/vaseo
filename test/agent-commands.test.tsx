import { expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { AppRoot, createAppState } from "../src/app-root";
import type { HostRuntime } from "../src/paseo/host-runtime";
import { skillAt } from "../src/ui/agent/mentions";
import { inlineSkills, parseSlash, SLASH_COMMANDS, slashMatches, withAgentCommands } from "../src/ui/agent/slash";

const at = new Date().toISOString();
const command = (name: string, description = `About ${name}`, argumentHint = "") => ({ name, description, argumentHint });
const THEIRS = [command("compact", "Free up\n context", "[what to keep]"), command("code-review"), command("codebase-design"), command("tools:deploy"), command("model", "The agent's own")];

/** The whole app, writing to an agent that has commands of its own. */
async function mount(load: () => Promise<unknown> = async () => THEIRS) {
  const state = createAppState();
  const { store, ui } = state;
  store.actions.addHost({ id: "h", label: "Host", url: "ws://localhost/ws" });
  store.actions.setWorkspaces("h", [{ id: "w", title: "Workspace" }] as never);
  store.actions.setAgents("h", [{ id: "a", workspaceId: "w", title: "Agent a", status: "idle", provider: "claude", createdAt: at, updatedAt: at }] as never);
  ui.actions.selectWorkspace("h", "w");
  const sent: string[] = [];
  state.runtimes.get = () =>
    ({ openTimeline: () => () => {}, loadChanges: async () => {}, agentCommands: load, send: async (_id: string, text: string) => void sent.push(text) }) as unknown as HostRuntime;
  const t = await testRender(<AppRoot state={state} />, { width: 130, height: 34 });
  const settle = async () => {
    await Bun.sleep(25);
    await t.renderOnce();
  };
  await settle();
  ui.actions.setFocus("composer");
  await settle();
  const act = async (fn: () => unknown) => {
    await fn();
    await settle();
  };
  return {
    ui, sent, t, settle,
    type: (text: string) => act(() => t.mockInput.typeText(text)),
    tab: () => act(() => t.mockInput.pressTab()),
    down: () => act(() => t.mockInput.pressArrow("down")),
    enter: () => act(() => t.mockInput.pressEnter()),
    draft: () => ui.getState().drafts["h:a"] ?? "",
    frame: () => t.captureCharFrame(),
  };
}

test("the agent's commands and skills are listed, completed with Tab and sent with their arguments", async () => {
  const c = await mount();
  try {
    await c.type("/co");
    for (const name of ["/compact", "/code-review", "/codebase-design"]) expect(c.frame()).toContain(name);
    expect(c.frame()).toContain("[what to keep] · Free up context");
    await c.type("m");
    await c.tab();
    expect(c.draft()).toBe("/compact ");
    await c.type("keep the plan");
    await c.enter();
    expect(c.sent).toEqual(["/compact keep the plan"]);
    expect(c.draft()).toBe("");
  } finally {
    c.t.renderer.destroy();
  }
});

test("Tab extends to what the matches share, then highlights one, then takes it", async () => {
  const c = await mount();
  try {
    await c.type("/cod");
    await c.tab();
    expect(c.draft()).toBe("/code");
    await c.tab();
    expect(c.draft()).toBe("/code");
    expect(c.frame()).toContain("▌/code-review");
    await c.down();
    await c.tab();
    expect(c.draft()).toBe("/codebase-design ");
    await c.enter();
    expect(c.sent).toEqual(["/codebase-design"]);
    // On a bare slash too, and on a name that starts another one.
    await c.type("/");
    await c.tab();
    expect(c.frame()).toContain("▌/agents");
    await c.type("mod");
    await c.tab();
    expect(c.draft()).toBe("/mode");
    await c.tab();
    expect(c.draft()).toBe("/mode ");
    await c.enter();
    expect(c.ui.getState().modal).toEqual({ kind: "mode" });
    expect(c.sent).toHaveLength(1);
  } finally {
    c.t.renderer.destroy();
  }
});

test("Enter before the list has arrived waits for it", async () => {
  let arrive!: (list: unknown) => void;
  const list = new Promise((r) => (arrive = r));
  const c = await mount(() => list);
  try {
    await c.type("/compact");
    expect(c.frame()).toContain("Reading this agent's commands");
    await c.enter();
    expect(c.sent).toEqual([]);
    arrive(THEIRS);
    await c.settle();
    expect(c.sent).toEqual(["/compact"]);
    await c.type("/nonsense");
    await c.enter();
    expect(c.sent).toHaveLength(1);
    expect(c.draft()).toBe("/nonsense");
  } finally {
    c.t.renderer.destroy();
  }
});

test("when the list cannot be read it says so, and the line is sent as typed", async () => {
  const c = await mount(async () => {
    throw new Error("agent is gone");
  });
  try {
    await c.type("/compact now");
    expect(c.draft()).toBe("/compact now");
    await c.enter();
    expect(c.sent).toEqual(["/compact now"]);
    await c.type("/x");
    expect(c.frame()).toContain("agent is gone");
  } finally {
    c.t.renderer.destroy();
  }
});

test("vaseo keeps its own names, and a plugin's command is found without the plugin", () => {
  const list = withAgentCommands(SLASH_COMMANDS, THEIRS);
  expect(list.filter((c) => c.name === "model")).toHaveLength(1);
  expect("run" in parseSlash("/model", list)!.command).toBe(true);
  expect(slashMatches("/dep", list).map((c) => c.name)).toEqual(["tools:deploy"]);
  expect(slashMatches("/de", list).map((c) => c.name)).toEqual(["delete", "tools:deploy"]);
  expect(parseSlash("/deploy now", list)).toMatchObject({ command: { name: "tools:deploy" }, args: "now" });
});

const SKILLS = [
  { ...command("clear", "Start over"), kind: "command" },
  ...["skill:code-review", "skill:codebase-design", "skill:tdd"].map((name) => ({ ...command(name), kind: "skill" })),
];

test("in the middle of a prompt / lists the skills, and Tab completes one there", async () => {
  const c = await mount(async () => SKILLS);
  try {
    await c.type("Fix the bug, then /");
    for (const name of ["/skill:code-review", "/skill:codebase-design", "/skill:tdd"]) expect(c.frame()).toContain(name);
    expect(c.frame()).toContain("tab complete");
    for (const not of ["/clear", "/agents", "/fork"]) expect(c.frame()).not.toContain(not); // only work as a whole message
    await c.type("td");
    await c.tab();
    expect(c.draft()).toBe("Fix the bug, then /skill:tdd ");
    // Several: what they share, then a pick with the arrows, which Enter takes without sending.
    await c.type("and /code");
    await c.tab();
    await c.down();
    await c.enter();
    expect(c.draft()).toMatch(/^Fix the bug, then \/skill:tdd and \/skill:code(-review|base-design) $/);
    expect(c.sent).toEqual([]);
    await c.enter();
    expect(c.sent).toHaveLength(1);
  } finally {
    c.t.renderer.destroy();
  }
});

test("a path in a prompt is left alone, and Enter sends it even while skills are listed", async () => {
  const c = await mount(async () => SKILLS);
  try {
    await c.type("look in /tmp");
    await c.tab();
    expect(c.draft()).toBe("look in /tmp  "); // indents, as in any text
    await c.enter();
    await c.type("why /td");
    expect(c.frame()).toContain("/skill:tdd");
    await c.enter();
    expect(c.sent).toEqual(["look in /tmp", "why /td"]);
  } finally {
    c.t.renderer.destroy();
  }
});

test("which word is a skill, and which entries are skills", () => {
  const at = (text: string, cursor = text.length) => skillAt(text, cursor)?.query;
  expect([at("use /re"), at("use /"), at("line\n/re"), at("(see /re"), at("use /re now", 7)]).toEqual(["re", "", "re", "re", "re"]);
  expect([at("/re"), at("  /re"), at("and/or"), at("src/a"), at("/usr/bin"), at("in /usr/bin"), at("use /re now")]).toEqual(Array(7).fill(undefined));
  expect(inlineSkills(SKILLS).map((c) => c.name)).toEqual(["skill:code-review", "skill:codebase-design", "skill:tdd"]);
  expect(inlineSkills(THEIRS)).toHaveLength(THEIRS.length); // a daemon that does not say which is which
});
