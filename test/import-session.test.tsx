import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { demoState, HOST, seed, sessions } from "../scripts/demo-data";
import { AppRoot } from "../src/app-root";
import { HostRuntime, type RecentSession } from "../src/paseo/host-runtime";
import { createSessionStore } from "../src/stores/session";
import { emptyReason, firstVisible, folderLabel, hasMore, importProviders, importTarget, mergeSessions, nextLimit, sessionPreview, sessionTitle, wrapLines, type Listing } from "../src/ui/import-session/model";

const session = (id: string, minutesAgo = 0, more: Partial<RecentSession> = {}): RecentSession => ({
  providerId: "claude", providerLabel: "Claude", providerHandleId: id, cwd: "/work/acme-web", title: `Session ${id}`,
  firstPromptPreview: null, lastPromptPreview: null, lastActivityAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(), ...more,
});
const list = (more: Partial<Listing> = {}): Listing => ({ entries: [], imported: 0, error: null, loading: false, limit: 15, ...more });
const P = [{ provider: "claude", label: "Claude" }, { provider: "codex", label: "Codex" }];

describe("import session model", () => {
  test("every provider that is on is asked, ready or not", () => {
    expect(importProviders({ entries: [{ provider: "claude", label: "Claude", status: "ready" }, { provider: "codex", status: "unavailable" }, { provider: "x", enabled: false }] }))
      .toEqual([{ provider: "claude", label: "Claude" }, { provider: "codex", label: "codex" }]);
    expect(importProviders(null)).toEqual([]);
  });

  test("sessions of all providers are one list, latest first, each once", () => {
    const [a, b, c] = [session("a", 30), session("b", 10, { providerId: "codex" }), session("c", 20)];
    expect(mergeSessions({ claude: list({ entries: [a, c, a] }), codex: list({ entries: [b] }) }, P).map((s) => s.providerHandleId)).toEqual(["b", "c", "a"]);
    expect(mergeSessions({ claude: list({ entries: [a] }), codex: list({ entries: [b] }) }, [P[1]!])).toEqual([b]);
  });

  test("a full list may have more, up to what the daemon gives", () => {
    const full = (n: number) => list({ limit: n, entries: Array.from({ length: n }, (_, i) => session(String(i))) });
    expect([nextLimit(15), nextLimit(45), nextLimit(90), nextLimit(200)]).toEqual([45, 90, 200, 200]);
    expect([hasMore({ claude: full(15) }, P), hasMore({ claude: list({ entries: [session("a")] }) }, P), hasMore({ claude: full(200) }, P)]).toEqual([true, false, false]);
  });

  test("a session is named by its title or first prompt, and previewed by its last", () => {
    expect(sessionTitle(session("a", 0, { title: "  ", firstPromptPreview: "first" }))).toBe("first");
    expect(sessionPreview(session("a", 0, { firstPromptPreview: "first", lastPromptPreview: "last" }))).toBe("last");
    const bare = session("a", 0, { title: null });
    expect([sessionTitle(bare), sessionPreview(bare)]).toEqual(["Untitled session", "No prompt preview"]);
  });

  test("an empty list says why, once every provider has answered", () => {
    const why = (claude: Listing, filter = "", query = "") => emptyReason({ claude, codex: list({ error: "not found" }) }, P, filter, query);
    expect(why(list({ loading: true }))).toBeNull();
    expect(why(list({ entries: [session("a")] }))).toBeNull();
    expect(why(list({ error: "no" }))).toBeNull(); // the errors say enough
    expect(why(list())).toBe("No recent sessions to import.");
    expect(why(list(), "claude")).toBe("No Claude sessions found.");
    expect(why(list({ imported: 2 }))).toBe("All recent sessions are already imported.");
    expect(why(list({ imported: 2 }), "", "zzz")).toBe("No sessions match your search.");
    expect(emptyReason({}, [], "", "")).toContain("No agent is turned on");
  });

  test("a folder is named by the innermost project it is in", () => {
    const projects = [{ name: "web", root: "/work/web" }, { name: "ui", root: "/work/web/ui/" }, { name: "win", root: "C:\\Work\\App" }];
    expect(folderLabel("/work/web", projects)).toBe("web");
    expect(folderLabel("/work/web/api/v1", projects)).toBe("web · api/v1");
    expect(folderLabel("/work/web/ui/src", projects)).toBe("ui · src");
    expect(folderLabel("/work/website", projects)).toBe("/work/website");
    expect(folderLabel("c:\\work\\app\\src", projects)).toBe("win · src");
  });

  test("only a session of this workspace's folder goes into it", () => {
    const at = { workspaceId: "w", cwd: "/work/web" };
    expect(importTarget("/work/web/", { ...at, scoped: false })).toEqual({ workspaceId: "w" });
    expect(importTarget("/work/api", { ...at, scoped: false })).toEqual({});
    expect(importTarget("/link/to/web", { ...at, scoped: true })).toEqual({ workspaceId: "w" }); // the host matched it
    expect(importTarget("/work/web", { scoped: false })).toEqual({});
    expect(importTarget("/work/web", { ...at, scoped: true, newWorkspace: true })).toEqual({ newWorkspace: true });
  });

  test("text is broken at spaces and cut with an ellipsis", () => {
    expect(wrapLines("one two  three\nfour", 9, 3)).toEqual(["one two", "three", "four"]);
    expect(wrapLines("one two three four", 9, 1)).toEqual(["one two…"]);
    expect(wrapLines("abcdefghijkl", 5, 3)).toEqual(["abcde", "fghij", "kl"]);
    expect(wrapLines("漢字漢字", 5, 2)).toEqual(["漢字", "漢字"]);
    expect(wrapLines("", 5, 2)).toEqual([]);
  });

  test("the list scrolls no further than it must", () => {
    expect(firstVisible([3, 3, 3, 3], 1, 6, 0)).toBe(0);
    expect(firstVisible([3, 3, 3, 3], 2, 6, 0)).toBe(1);
    expect(firstVisible([3, 3, 3, 3], 0, 6, 2)).toBe(0);
    expect(firstVisible([3, 3], 1, 6, 1)).toBe(0); // it got shorter
    expect(firstVisible([9, 9], 1, 6, 0)).toBe(1);
  });
});

test("the runtime asks one provider, and an imported agent is known at once", async () => {
  const store = createSessionStore();
  store.actions.addHost({ id: "h", label: "h", url: "ws://x/ws" });
  const rt = new HostRuntime({ id: "h", label: "h", url: "ws://x/ws" }, store);
  const calls: unknown[] = [];
  (rt as unknown as { client: object }).client = { daemon: {
    fetchRecentProviderSessions: async (o: unknown) => { calls.push(o); return { entries: [session("a")], filteredAlreadyImportedCount: 2, providerErrors: [{ provider: "claude", message: " slow " }] }; },
    importAgent: async (o: unknown) => { calls.push(o); return { id: "new", workspaceId: "w", status: "idle", labels: {} }; },
  } };
  expect(await rt.recentSessions({ provider: "claude", limit: 15, cwd: "/w", query: "q" })).toMatchObject({ sessions: [{ providerHandleId: "a" }], imported: 2, error: "slow" });
  await rt.importSession(session("a"), { workspaceId: "w" });
  expect(calls).toEqual([{ providers: ["claude"], limit: 15, cwd: "/w", query: "q" }, { providerId: "claude", providerHandleId: "a", cwd: "/work/acme-web", workspaceId: "w" }]);
  expect(store.getState().hosts.h!.agents.new).toBeDefined();
  await expect(rt.importSession(session("a", 0, { cwd: "" }))).rejects.toThrow("which folder");
});

/** The whole app on the demo host, with what the dialog asked for. */
async function mount(over: Record<string, unknown> = {}, size = { width: 120, height: 40 }) {
  const state = demoState({ theme: "catppuccin-mocha", reduceMotion: true });
  seed(state, { workspace: "w-checkout", agent: "a-checkout" });
  const base = (state.runtimes as unknown as { get: () => Record<string, any> }).get();
  const asked: { provider: string; cwd?: string; query?: string; limit: number }[] = [];
  const imported: { id: string; target: unknown }[] = [];
  const runtime: Record<string, any> = {
    ...base,
    // For the New workspace form.
    branches: async () => ({ branches: [] }), pullRequests: async () => [], worktrees: async () => [], listModels: async () => ({ models: [] }),
    importSession: async (s: RecentSession, target: { workspaceId?: string }) => {
      imported.push({ id: s.providerHandleId, target });
      const agent = { ...Object.values(state.store.getState().hosts[HOST]!.agents)[0]!, id: "new", title: s.title, workspaceId: target.workspaceId ?? "w-rate" };
      state.store.actions.upsertAgent(HOST, agent);
      return agent;
    },
    ...over,
  };
  const list = runtime.recentSessions;
  runtime.recentSessions = (o: (typeof asked)[number]) => { asked.push(o); return list(o); };
  Object.assign(state.runtimes, { get: () => runtime, setDefaultHost: () => {} });
  state.ui.actions.setFocus("main");
  const t = await testRender(<AppRoot state={state} />, size);
  const settle = async (ms = 30) => {
    await Bun.sleep(ms);
    await t.renderOnce();
    await t.renderOnce();
  };
  await settle();
  const frame = () => t.captureCharFrame();
  const clickOn = async (label: string) => {
    const lines = frame().split("\n");
    const y = lines.findIndex((l) => l.includes(label));
    expect([label, y >= 0]).toEqual([label, true]);
    await t.mockMouse.click(lines[y]!.indexOf(label) + 1, y);
    await settle();
  };
  const press = async (key: string, mods?: { ctrl?: boolean }) => {
    t.mockInput.pressKey(key, mods);
    await settle();
  };
  const type = async (text: string) => {
    for (const ch of text) t.mockInput.pressKey(ch);
    await settle();
  };
  return { ...state, t, settle, frame, clickOn, press, type, asked, imported };
}

describe("import session dialog", () => {
  // The dialog updates outside act(), which React warns about.
  const error = console.error;
  beforeAll(() => void (console.error = () => {}));
  afterAll(() => void (console.error = error));

  test("Space a i lists this workspace's sessions, and Enter makes a tab of the latest", async () => {
    const m = await mount();
    try {
      for (const k of [" ", "a", "i"]) await m.press(k);
      expect(m.ui.getState().modal?.kind).toBe("importSession");
      expect(m.asked).toEqual(["claude", "codex", "opencode"].map((provider) => ({ provider, limit: 15, cwd: "/work/acme-web" })));
      expect(m.frame()).toContain("This workspace  Show all");
      expect(m.frame()).toContain("Card brand icons");
      expect(m.frame()).toContain("Now add Diners Club");
      expect(m.frame()).not.toContain("Token bucket");
      expect(m.frame()).toContain("Could not load OpenCode sessions");
      expect(m.frame()).toContain("OpenCode binary not found");
      m.t.mockInput.pressEnter();
      await m.settle();
      expect(m.imported).toEqual([{ id: "s1", target: { workspaceId: "w-checkout" } }]);
      const u = m.ui.getState();
      expect([u.modal, u.tabs[`${HOST}:w-checkout`]!.active, u.focus]).toEqual([null, "new", "composer"]);
    } finally {
      m.t.renderer.destroy();
    }
  });

  test("Show all lists every folder; a session from another one opens its own workspace", async () => {
    const m = await mount();
    try {
      m.ui.actions.openModal({ kind: "importSession" });
      await m.settle();
      await m.clickOn("Show all");
      expect(m.asked.at(-1)).toEqual({ provider: "opencode", limit: 15 });
      expect(m.frame()).toContain("acme-web · packages/ui");
      expect(m.frame()).toContain("Why does the button flicker");
      await m.clickOn("Token bucket");
      expect(m.imported).toEqual([{ id: "s3", target: {} }]);
      expect(m.ui.getState().selectedWorkspace[HOST]).toBe("w-rate");
      expect(m.ui.getState().tabs[`${HOST}:w-rate`]!.active).toBe("new");
    } finally {
      m.t.renderer.destroy();
    }
  });

  test("typing asks the host once, and Enter does not import from the list before that", async () => {
    const m = await mount();
    try {
      m.ui.actions.openModal({ kind: "importSession" });
      await m.settle();
      await m.press("a", { ctrl: true });
      const before = m.asked.length;
      await m.type("adr");
      m.t.mockInput.pressEnter();
      await m.settle();
      expect(m.imported).toEqual([]);
      await m.settle(250);
      expect(m.asked.slice(before)).toEqual(["claude", "codex", "opencode"].map((provider) => ({ provider, limit: 15, query: "adr" })));
      expect(m.frame()).toContain("Token bucket");
      expect(m.frame()).not.toContain("Card brand icons");
      await m.type("zz");
      await m.settle(250);
      expect(m.frame()).toContain("No sessions match your search.");
    } finally {
      m.t.renderer.destroy();
    }
  });

  test("the arrows and the list choose an agent; Retry asks only that one again", async () => {
    let broken = true;
    const m = await mount({
      recentSessions: async ({ provider }: { provider: string }) => {
        if (provider === "opencode" && broken) throw new Error("timed out");
        return { sessions: provider === "opencode" ? [session("oc", 1, { providerId: "opencode", providerLabel: "OpenCode" })] : sessions().filter((s) => s.providerId === provider), imported: 0, error: null };
      },
    });
    try {
      m.ui.actions.openModal({ kind: "importSession" });
      await m.settle();
      m.t.mockInput.pressArrow("right");
      await m.settle();
      expect(m.frame()).toContain("‹ Claude ›");
      expect(m.frame()).not.toContain("flicker");
      expect(m.frame()).not.toContain("Could not load");
      await m.clickOn("‹ Claude ›");
      expect(m.frame()).toContain("Sessions of");
      await m.clickOn("OpenCode");
      expect(m.frame()).toContain("timed out");
      broken = false;
      const before = m.asked.length;
      await m.clickOn("Retry");
      expect(m.asked.slice(before).map((a) => a.provider)).toEqual(["opencode"]);
      expect(m.frame()).not.toContain("Could not load");
      expect(m.frame()).toContain("Session oc");
    } finally {
      m.t.renderer.destroy();
    }
  });

  test("Load more asks for a longer list where there is more, and stays in place", async () => {
    const m = await mount({
      recentSessions: async ({ provider, limit }: { provider: string; limit: number }) => ({ sessions: provider === "claude" ? Array.from({ length: Math.min(limit, 20) }, (_, i) => session(`n${i}`, i)) : [], imported: 0, error: null }),
    });
    try {
      m.ui.actions.openModal({ kind: "importSession" });
      await m.settle();
      m.t.mockInput.pressArrow("up"); // round to the end
      await m.settle();
      expect(m.frame()).toContain("Load more");
      const before = m.asked.length;
      m.t.mockInput.pressEnter();
      await m.settle();
      expect(m.asked.slice(before)).toEqual([{ provider: "claude", limit: 45, cwd: "/work/acme-web" }]);
      expect(m.frame()).toMatch(/▌○ Session n14/);
      expect(m.frame()).not.toContain("Load more");
    } finally {
      m.t.renderer.destroy();
    }
  });

  test("a failed import says why and can be tried again; one still running when closed does not take over", async () => {
    let settleImport: (agent: object) => void = () => {};
    let fail = true;
    const m = await mount({
      importSession: () => (fail ? Promise.reject(new Error("Provider session is already imported")) : new Promise((done) => (settleImport = done))),
    });
    try {
      m.ui.actions.openModal({ kind: "importSession" });
      await m.settle();
      m.t.mockInput.pressEnter();
      await m.settle();
      expect(m.frame()).toContain("already imported");
      expect(m.ui.getState().modal?.kind).toBe("importSession");
      fail = false;
      m.t.mockInput.pressEnter();
      await m.settle();
      expect(m.frame()).toContain("Importing…");
      m.ui.actions.closeModal();
      await m.settle();
      settleImport({ id: "new", workspaceId: "w-rate", cwd: "/work/acme-api" });
      await m.settle();
      expect(m.ui.getState().selectedWorkspace[HOST]).toBe("w-checkout");
      expect(m.ui.getState().toasts.at(-1)?.text).toContain("Imported");
    } finally {
      m.t.renderer.destroy();
    }
  });

  test("New workspace offers it too, for a workspace of its own", async () => {
    const m = await mount();
    try {
      const opened = { kind: "importSession" as const, hostId: HOST, newWorkspace: true };
      await m.press("N");
      await m.clickOn("Import a session…");
      expect(m.ui.getState().modal).toEqual(opened);
      m.ui.actions.closeModal();
      await m.press("N");
      m.t.mockInput.pressEnter(); // the project row's list
      await m.settle();
      await m.clickOn("Import a session…");
      expect(m.ui.getState().modal).toEqual(opened);
      m.ui.actions.closeModal();
      await m.press("N");
      await m.press("o", { ctrl: true });
      expect(m.ui.getState().modal).toEqual(opened);
      expect(m.ui.getState().newWorkspace).toBeNull();
      expect(m.frame()).toContain("Sessions on");
      expect(m.frame()).not.toContain("Show all");
      m.t.mockInput.pressEnter();
      await m.settle();
      expect(m.imported).toEqual([{ id: "s1", target: { newWorkspace: true } }]);
    } finally {
      m.t.renderer.destroy();
    }
  });

  test("it fits a phone and a short terminal", async () => {
    for (const size of [{ width: 42, height: 30 }, { width: 80, height: 16 }]) {
      const m = await mount({}, size);
      try {
        m.ui.actions.openModal({ kind: "importSession" });
        await m.settle();
        expect(m.frame()).toMatch(/▌○ Card brand icons/);
      } finally {
        m.t.renderer.destroy();
      }
    }
  });
});
