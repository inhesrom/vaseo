// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { describe, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { DEFAULT_SETTINGS } from "../src/config/settings";
import { AppContext } from "../src/stores/context";
import { createSessionStore } from "../src/stores/session";
import { createSettingsStore } from "../src/stores/settings";
import { createUiStore } from "../src/stores/ui";
import { lastChoice, stepThinking, thinkingLevel } from "../src/ui/modals/thinking";
import { NewAgentModal } from "../src/ui/modals/NewAgentModal";

export function harness(over: { modes?: unknown[]; models?: unknown[]; agents?: unknown[] } = {}) {
  const store = createSessionStore();
  store.actions.addHost({ id: "h", label: "h", url: "ws://x/ws" });
  store.actions.setActiveHost("h");
  store.actions.setProjects("h", [{ projectId: "p", projectDisplayName: "proj" } as never]);
  store.actions.setWorkspaces("h", [{ id: "w1", projectId: "p", title: "vaseo", workspaceDirectory: "/r/vaseo", status: "done" } as never]);
  if (over.agents) store.actions.setAgents("h", over.agents as never);
  const ui = createUiStore();
  ui.actions.selectWorkspace("h", "w1");
  ui.actions.openModal({ kind: "newAgent" });
  const created: Record<string, unknown>[] = [];
  const runtimes = {
    get: () => ({
      providers: async () => ({ entries: [
        { provider: "claude", label: "Claude", enabled: true, status: "ready", modes: over.modes ?? [{ id: "default", label: "Default" }] },
        { provider: "opencode", label: "OpenCode", enabled: true, status: "ready", modes: [{ id: "build", label: "Build" }] },
      ] }),
      listModels: async (p: string) => ({ models: p === "claude"
        ? over.models ?? [{ id: "haiku", label: "Haiku" }, { id: "sonnet", label: "Sonnet" }, { id: "opus", label: "Opus" }]
        : [{ id: "glm", label: "GLM" }] }),
      createAgent: async (o: Record<string, unknown>) => { created.push(o); return { id: "new-1" }; },
    }),
  } as never;
  const settings = createSettingsStore(DEFAULT_SETTINGS, [], { persist: false });
  return { store, ui, runtimes, settings, created };
}

async function open(h = harness()) {
  const t = await testRender(
    <AppContext.Provider value={h}><box width={100} height={26}><NewAgentModal /></box></AppContext.Provider>,
    { width: 100, height: 26 },
  );
  await Bun.sleep(30);
  await t.renderOnce();
  return { t, ...h };
}

describe("the new-agent form", () => {
  test("down/up move between the rows", async () => {
    const origError = console.error;
    console.error = () => {};
    try {
      const c = await open();
      // The row line itself (the label followed by the value), not any other line that says "Mode".
      const row = (frame: string, name: string) => frame.split("\n").find((l) => new RegExp(`${name}\\s+‹`).test(l)) ?? "";
      // Provider is focused first; ↓ goes to Model, ↓ to Mode, ↑ back to Model.
      expect(row(c.t.captureCharFrame(), "Provider")).toContain("▌");
      c.t.mockInput.pressArrow("down");
      await Bun.sleep(35); await c.t.renderOnce();
      expect(row(c.t.captureCharFrame(), "Model")).toContain("▌");
      c.t.mockInput.pressArrow("down");
      await Bun.sleep(35); await c.t.renderOnce();
      expect(row(c.t.captureCharFrame(), "Mode")).toContain("▌");
      c.t.mockInput.pressArrow("up");
      await Bun.sleep(35); await c.t.renderOnce();
      expect(row(c.t.captureCharFrame(), "Model")).toContain("▌");
      c.t.renderer.destroy();
    } finally { console.error = origError; }
  });

  test("Enter on Model opens the list and the arrows pick a model", async () => {
    const origError = console.error;
    console.error = () => {};
    try {
      const c = await open();
      c.t.mockInput.pressArrow("down"); // Model
      await Bun.sleep(35); await c.t.renderOnce();
      c.t.mockInput.pressEnter(); // browse
      await Bun.sleep(35); await c.t.renderOnce();
      expect(c.t.captureCharFrame()).toContain("Haiku");
      c.t.mockInput.pressArrow("down");
      await Bun.sleep(35); await c.t.renderOnce();
      c.t.mockInput.pressEnter();
      await Bun.sleep(35); await c.t.renderOnce();
      const frame = c.t.captureCharFrame();
      expect(frame).toContain("Sonnet"); // the row now shows the picked model
      expect(frame).not.toContain("Haiku"); // and the list is closed
      c.t.renderer.destroy();
    } finally { console.error = origError; }
  });

  test("typing a letter on a row opens its list already filtered", async () => {
    const origError = console.error;
    console.error = () => {};
    try {
      const c = await open(); // Provider row is focused
      c.t.mockInput.pressKey("o"); // OpenCode
      await Bun.sleep(35); await c.t.renderOnce();
      const frame = c.t.captureCharFrame();
      expect(frame).toContain("OpenCode");
      expect(frame).not.toContain("Claude"); // filtered out, not merely scrolled away
      c.t.mockInput.pressEnter();
      await Bun.sleep(35); await c.t.renderOnce();
      expect(c.t.captureCharFrame()).toContain("OpenCode"); // the Provider row now shows it
      c.t.renderer.destroy();
    } finally { console.error = origError; }
  });
});

const LEVELS = [{ id: "low", label: "Low" }, { id: "medium", label: "Medium" }, { id: "high", label: "High" }];
const OPUS = { id: "opus", label: "Opus", thinkingOptions: LEVELS, defaultThinkingOptionId: "medium" };

describe("the thinking level of a new agent", () => {
  const agent = (id: string, more: object) => ({ [id]: { id, provider: "claude", model: "opus", updatedAt: "2026-01-01", ...more } }) as never;
  const level = (agents: object, picked: string | null = null, here?: { provider: string; thinking?: string }) => thinkingLevel(OPUS, "claude", picked, agents as never, here);

  test("what you picked, else what your last agent like it really ran with, else the model's default", () => {
    expect(level({})).toEqual({ id: "medium", label: "Medium", note: "model default" });
    // Started without a level, and the provider's own settings made it high.
    const ran = agent("a", { thinkingOptionId: null, effectiveThinkingOptionId: "high" });
    expect(level(ran)).toEqual({ id: "high", label: "High", note: "like your last agent" });
    expect(level(ran, "low")).toEqual({ id: "low", label: "Low", note: "" });
    expect(level(ran, "gone")?.id).toBe("high");
    const newer = { thinkingOptionId: "low", updatedAt: "2026-02-01" };
    expect(level({ ...(ran as object), ...(agent("b", newer) as object) })?.id).toBe("low");
    expect(level(ran, null, { provider: "claude", thinking: "low" })).toEqual({ id: "low", label: "Low", note: "last used in this workspace" });
    expect(level(ran, null, { provider: "codex", thinking: "low" })?.id).toBe("high"); // another provider's
    expect(level({ ...(ran as object), ...(agent("b", { ...newer, model: "haiku" }) as object) })?.id).toBe("high"); // same model first
    for (const other of [{ ...newer, provider: "codex" }, { thinkingOptionId: "default" }, { thinkingOptionId: "ultra" }]) expect(level(agent("b", other))?.id).toBe("medium");
  });

  test("a model without levels has none, and an unknown default is said to be one", () => {
    expect(thinkingLevel({ id: "x", label: "X" }, "claude", null, {})).toBeUndefined();
    const model = { ...OPUS, defaultThinkingOptionId: undefined };
    const unknown = thinkingLevel(model, "claude", null, {});
    expect(unknown).toMatchObject({ id: null, label: "model default" });
    expect(stepThinking(model, unknown, 1)).toBe("low");
    expect(stepThinking(model, unknown, -1)).toBe("high");
    expect(stepThinking(OPUS, level({}, "high"), 1)).toBe("low"); // round, with no nameless default between
  });

  test("the form shows it, the arrows change it, and the agent starts with it", async () => {
    const origError = console.error;
    console.error = () => {};
    // No modes, as with pi: the row that said "default" and never moved is gone.
    const c = await open(harness({ modes: [], models: [OPUS, { id: "haiku", label: "Haiku" }] }));
    const press = async (k: "up" | "down" | "left" | "right" | "enter") => {
      if (k === "enter") c.t.mockInput.pressEnter();
      else c.t.mockInput.pressArrow(k);
      await Bun.sleep(35);
      await c.t.renderOnce();
    };
    const row = (name: string) => c.t.captureCharFrame().split("\n").find((l) => new RegExp(`${name}\\s+‹`).test(l)) ?? "";
    try {
      expect(row("Thinking")).toContain("‹ Medium ›  model default");
      expect(row("Mode")).toBe("");
      await press("down");
      await press("right"); // Haiku has no levels
      expect(row("Thinking")).toBe("");
      await press("left");
      await press("down");
      expect(row("Thinking")).toContain("▌");
      await press("right");
      expect(row("Thinking")).toContain("‹ High ›");
      expect(row("Thinking")).not.toContain("default");
      await press("enter");
      expect(c.created).toEqual([expect.objectContaining({ config: { provider: "claude/opus", thinkingOptionId: "high" } })]);
    } finally {
      c.t.renderer.destroy();
      console.error = origError;
    }
  });

  test("left alone, the level shown is still the one sent", async () => {
    const origError = console.error;
    console.error = () => {};
    const c = await open(harness({ modes: [], models: [OPUS] }));
    try {
      for (const _ of [1, 2]) {
        c.t.mockInput.pressArrow("down");
        await Bun.sleep(35);
      }
      c.t.mockInput.pressEnter();
      await Bun.sleep(35);
      expect(c.created[0]!.config).toEqual({ provider: "claude/opus", thinkingOptionId: "medium" });
    } finally {
      c.t.renderer.destroy();
      console.error = origError;
    }
  });
});

describe("a new agent tab continues with what the workspace last used", () => {
  const MODELS = [{ id: "haiku", label: "Haiku" }, OPUS, { ...OPUS, id: "sonnet", label: "Sonnet" }];
  const agent = (id: string, more: object) => ({ id, workspaceId: "w1", provider: "claude", model: "opus", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", ...more });
  const choice = (list: { id: string }[], remembered?: { provider: string }) => lastChoice(Object.fromEntries(list.map((a) => [a.id, a])) as never, "w1", remembered);

  test("the agent you last wrote to or started counts, and only in that workspace", () => {
    const old = agent("a", { model: "sonnet", thinkingOptionId: "high", lastUserMessageAt: "2026-03-01T00:00:00Z" });
    const started = agent("b", { model: "opus", thinkingOptionId: "low", createdAt: "2026-02-01T00:00:00Z", updatedAt: "2026-09-01T00:00:00Z" });
    expect(choice([started, old])).toEqual({ provider: "claude", model: "sonnet", thinking: "high" });
    expect(choice([started, { ...old, lastUserMessageAt: null } as never])).toEqual({ provider: "claude", model: "opus", thinking: "low" });
    const elsewhere = agent("c", { workspaceId: "w2", createdAt: "2026-08-01T00:00:00Z" });
    const helper = agent("d", { createdAt: "2026-08-01T00:00:00Z", labels: { "paseo.parent-agent-id": "a" } });
    expect(choice([old, elsewhere, helper])?.model).toBe("sonnet");
    expect(choice([elsewhere], { provider: "codex" })).toEqual({ provider: "codex" });
    expect(choice([agent("e", { thinkingOptionId: "default", effectiveThinkingOptionId: "high" })])?.thinking).toBe("high");
  });

  const form = async (agents: unknown[], prepare: (h: ReturnType<typeof harness>) => void = () => {}) => {
    const h = harness({ modes: [], models: MODELS, agents });
    prepare(h);
    const c = await open(h);
    const row = (name: string) => c.t.captureCharFrame().split("\n").find((l) => new RegExp(`${name}\\s+‹`).test(l)) ?? "";
    return { ...c, rows: () => ["Provider", "Model", "Thinking"].map((n) => /‹ (.*?) ›/.exec(row(n))?.[1]), row };
  };

  test("the form starts there, before the settings, and remembers it once the agent is gone", async () => {
    const origError = console.error;
    console.error = () => {};
    const used = [agent("a", { model: "sonnet", thinkingOptionId: "high" }), agent("b", { workspaceId: "w2", model: "opus", thinkingOptionId: "low", createdAt: "2026-05-01T00:00:00Z" })];
    const settings = (h: ReturnType<typeof harness>) => h.settings.actions.update({ agentDefaults: { provider: "opencode" } });
    const c = await form(used, settings);
    let again: Awaited<ReturnType<typeof form>> | null = null;
    try {
      expect(c.rows()).toEqual(["Claude", "Sonnet", "High"]);
      expect(c.row("Thinking")).toContain("last used in this workspace");
      c.t.mockInput.pressArrow("down");
      await Bun.sleep(35);
      c.t.mockInput.pressArrow("down");
      await Bun.sleep(35);
      c.t.mockInput.pressArrow("left"); // Medium
      await Bun.sleep(35);
      c.t.mockInput.pressEnter();
      await Bun.sleep(35);
      expect(c.created[0]!.config).toEqual({ provider: "claude/sonnet", thinkingOptionId: "medium" });
      const { workspaceMemory } = c.ui.getState();
      expect(workspaceMemory.agent).toEqual({ "h:w1": { provider: "claude", model: "sonnet", thinking: "medium" } });
      again = await form([], (h) => (settings(h), h.ui.setState({ workspaceMemory })));
      expect(again.rows()).toEqual(["Claude", "Sonnet", "Medium"]);
      again.t.renderer.destroy();
      again = await form([], settings); // a workspace without any: the settings
      expect(again.rows()[0]).toBe("OpenCode");
    } finally {
      c.t.renderer.destroy();
      again?.t.renderer.destroy();
      console.error = origError;
    }
  });

  test("a model that is no longer offered gives way", async () => {
    const origError = console.error;
    console.error = () => {};
    const c = await form([agent("a", { model: "retired", thinkingOptionId: "high" })]);
    try {
      expect(c.rows().slice(0, 2)).toEqual(["Claude", "Haiku"]);
    } finally {
      c.t.renderer.destroy();
      console.error = origError;
    }
  });
});
