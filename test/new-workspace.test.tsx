import { afterEach, describe, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { AppRoot, createAppState } from "../src/app-root";
import type { HostRuntime } from "../src/paseo/host-runtime";
import { normalizeFolderPath } from "../src/ui/new-workspace/FolderPicker";
import {
  asRepository, branchName, emptyForm, hostChoices, makePlan, projectChoices, repoLabel, rowsFor, situation, takenBy, usualFolder, usualProtocol, workInChoices,
  type Form, type Plan,
} from "../src/ui/new-workspace/model";
import { create, type Done } from "../src/ui/new-workspace/run";
import type { SidebarHost } from "../src/ui/sidebar/model";

const git = (id: string, path: string, key?: string) => ({ projectId: id, projectKey: key, projectDisplayName: id, projectRootPath: path, projectKind: "git" }) as never;
const ws = (id: string, projectId: string, dir: string, extra: object = {}) => ({ id, projectId, title: id, status: "done", workspaceDirectory: dir, activityAt: "2026-01-01T00:00:00Z", ...extra }) as never;
const mac: SidebarHost = {
  hostId: "mac", label: "Mac Mini", agents: {},
  projects: { app: git("app", "/Users/me/repo/app", "remote:github.com/me/app"), local: git("local", "/Users/me/repo/local"), notes: { projectId: "notes", projectDisplayName: "notes", projectRootPath: "/Users/me/notes", projectKind: "non_git" } as never },
  workspaces: { m1: ws("m1", "app", "/Users/me/repo/app", { gitRuntime: { currentBranch: "main", remoteUrl: "git@github.com:me/App.git" }, activityAt: "2026-02-01T00:00:00Z" }) },
};
const ryzen: SidebarHost = { hostId: "ryzen", label: "mini-ryzen", agents: {}, projects: { srv: git("srv", "/home/me/srv", "remote:gitlab.com/me/srv") }, workspaces: {} };
const choices = projectChoices([mac, ryzen]);
const key = (label: string) => choices.find((c) => c.label === label)!.key;
const form = (change: Partial<Form>): Form => ({ ...emptyForm(), ...change });

describe("the form as data", () => {
  test("projects of all hosts, last used first, and where another host could clone them from", () => {
    expect(choices.map((c) => [c.label, c.places.map((p) => p.hostId).join(), c.repo])).toEqual([["app", "mac", "git@github.com:me/App.git"], ["local", "mac", null], ["notes", "mac", null], ["srv", "ryzen", null]]);
    expect(choices[0]!.places[0]).toMatchObject({ path: "/Users/me/repo/app", branch: "main", git: true });
  });

  test("a host without the project clones it when there is an address, and says why when not", () => {
    const hosts = [{ hostId: "mac", label: "Mac", connected: true, canClone: true }, { hostId: "ryzen", label: "Ryzen", connected: true, canClone: true }, { hostId: "old", label: "Old", connected: true, canClone: false }, { hostId: "off", label: "Off", connected: false, canClone: false }];
    const notes = (source: Form["source"]) => hostChoices(hosts, source, choices).map((h) => (h.ok ? `ok ${h.note}`.trim() : h.note));
    expect(notes({ kind: "project", key: key("app") })).toEqual(["ok", "ok will be cloned here", "its Paseo is too old to clone", "not connected"]);
    expect(notes({ kind: "project", key: key("local") })[1]).toBe("does not have local, and there is no address to clone it from");
    expect(notes({ kind: "clone", repo: "a/b" })).toEqual(["ok will be cloned here", "ok will be cloned here", "its Paseo is too old to clone", "not connected"]);
    expect(notes({ kind: "folder", path: "/x", create: false })).toEqual(["ok", "ok", "ok", "not connected"]);
  });

  test("only the rows that apply", () => {
    const rows = (f: Form, workIn: "worktree" | "directory" | "existing", opts = {}) => rowsFor(f, situation(f, choices), workIn, { taken: false, thinking: true, modes: true, ...opts }).join(" ");
    const app = { source: { kind: "project" as const, key: key("app") }, hostId: "mac" };
    expect(rows(form(app), "worktree")).toBe("project host workIn start name open agent model mode thinking message create");
    expect(rows(form({ ...app, start: { kind: "branch", name: "dev" } }), "worktree")).toContain("start branch name open");
    expect(rows(form({ ...app, start: { kind: "branch", name: "dev" }, itself: true }), "worktree")).toContain("start branch open");
    expect(rows(form({ ...app, start: { kind: "branch", name: "dev" }, itself: true }), "worktree", { taken: true })).toContain("start name open");
    expect(rows(form({ ...app, start: { kind: "pull", number: 1, title: "x" } }), "worktree")).toContain("start open");
    expect(rows(form({ ...app, open: "terminal" }), "directory")).toBe("project host workIn open create");
    expect(rows(form({ ...app, hostId: "ryzen" }), "worktree")).toContain("host into workIn start");
    expect(rows(form({ source: { kind: "project", key: key("notes") }, hostId: "mac", open: "nothing" }), "directory")).toBe("project host open create");
  });

  test("a worktree by default for git, what you chose last, and the folder itself for a fresh clone", () => {
    const at = (source: Form["source"], hostId = "mac") => situation({ source, hostId }, choices);
    const app = { kind: "project" as const, key: key("app") };
    expect(workInChoices(at(app), [], app)).toEqual(["worktree", "directory"]);
    expect(workInChoices(at(app), [{ path: "/w", branch: "x" }], app, "directory")).toEqual(["directory", "worktree", "existing"]);
    expect(workInChoices(at({ kind: "clone", repo: "a/b" }), [], { kind: "clone", repo: "a/b" })[0]).toBe("directory");
    expect(workInChoices(at({ kind: "project", key: key("notes") }), [], app)).toEqual(["directory"]);
  });

  test("a branch in use cannot be checked out again", () => {
    const place = choices[0]!.places[0]!;
    expect(takenBy("main", place, [])).toBe("the project directory");
    expect(takenBy("dev", place, [{ path: "/w/one", branch: "dev" }])).toBe("the worktree one");
    expect(takenBy("free", place, [])).toBeNull();
    const f = form({ source: { kind: "project", key: key("app") }, hostId: "mac", start: { kind: "branch", name: "main" }, itself: true, open: "nothing" });
    expect(makePlan(f, situation(f, choices), "worktree", null, true)).toMatchObject({ itself: false });
  });

  test("a plan needs what it needs, and names the row that lacks it", () => {
    const plan = (f: Form, workIn: "worktree" | "directory" | "existing" = "worktree") => makePlan(f, situation(f, choices), workIn, { provider: "claude" }, false);
    expect(plan(form({}))).toMatchObject({ row: "project" });
    expect(plan(form({ source: { kind: "clone", repo: "a/b" }, hostId: "mac" }))).toMatchObject({ row: "into" });
    expect(plan(form({ source: { kind: "project", key: key("local") }, hostId: "ryzen" }))).toMatchObject({ row: "host" });
    expect(plan(form({ source: { kind: "project", key: key("app") }, hostId: "mac" }), "existing")).toMatchObject({ row: "existing" });
    const f = form({ source: { kind: "project", key: key("app") }, hostId: "mac" });
    expect(makePlan(f, situation(f, choices), "worktree", null, false)).toMatchObject({ row: "open" });
    expect(plan({ ...f, name: "my thing", message: "  go " })).toEqual({ hostId: "mac", label: "app", place: { projectId: "app", path: "/Users/me/repo/app" }, workIn: "worktree", start: null, itself: false, name: "my-thing", open: "agent", agent: { provider: "claude" }, message: "go" });
  });

  test("repositories, folders and names", () => {
    expect([asRepository(" me/app.git "), asRepository("https://gitlab.com/g/sub/p"), asRepository("git@host:me/x.git"), asRepository("just words"), asRepository("a/b/c"), asRepository("file:///etc")]).toEqual(["me/app", "https://gitlab.com/g/sub/p", "git@host:me/x.git", null, null, null]);
    expect([repoLabel("git@github.com:me/App.git"), repoLabel("https://x.dev/g/p/"), repoLabel("me/app")]).toEqual(["me/App", "g/p", "me/app"]);
    expect(usualFolder([...Object.values(mac.projects), { projectRootPath: "/tmp/x/y" }, { projectRootPath: "/tmp/x/z" }, { projectRootPath: "/tmp/x/w" }])).toBe("/Users/me/repo");
    expect(usualFolder([])).toBeNull();
    expect([usualProtocol(["git@a:b", "https://x", "ssh://y"]), usualProtocol([]), usualProtocol(["https://x", null])]).toEqual(["ssh", "https", "https"]);
    expect([branchName("  a b..c.lock"), branchName("feat/x"), branchName("///")]).toEqual(["a-b.c", "feat/x", ""]);
    expect(normalizeFolderPath("~/Lab/x/", "/home/me")).toEqual({ path: "/home/me/Lab/x" });
    expect(normalizeFolderPath('  "/tmp/a b"  ', "/h")).toEqual({ path: "/tmp/a b" });
    expect("error" in normalizeFolderPath("Lab/x", "/h")).toBe(true);
  });
});

test("trying again skips what is done, unless what it was made from changed", async () => {
  const calls: string[] = [];
  let broken = true;
  const runtime = {
    cloneRepository: async (repo: string, into: string) => (calls.push(`clone ${repo} ${into}`), { projectId: "p", path: `${into}/b` }),
    createWorkspace: async (o: { place: { path: string }; name?: string }) => (calls.push(`workspace ${o.place.path} ${o.name}`), `w-${o.name}`),
    createAgent: async (o: { workspaceId: string }) => {
      calls.push(`agent ${o.workspaceId}`);
      if (broken) throw new Error("no credit");
      return { id: "a" };
    },
  } as never;
  const plan: Plan = { hostId: "h", label: "b", clone: { repo: "a/b", into: "/r" }, workIn: "worktree", start: null, itself: false, name: "one", open: "agent", agent: { provider: "x" } };
  let done: Done = {};
  const steps: string[] = [];
  const go = (p: Plan) => create(p, runtime, done, (step, d) => { steps.push(step); done = d; });
  await expect(go(plan)).rejects.toThrow("no credit");
  expect(calls).toEqual(["clone a/b /r", "workspace /r/b one", "agent w-one"]);
  expect(steps).toEqual(["Cloning a/b…", "Making the worktree and running its setup…", "Starting the agent…"]);
  broken = false;
  calls.length = 0;
  expect(await go({ ...plan, message: "another try" })).toMatchObject({ workspaceId: "w-one", tab: "a" });
  expect(calls).toEqual(["agent w-one"]);
  calls.length = 0;
  await go({ ...plan, name: "two" });
  expect(calls).toEqual(["workspace /r/b two", "agent w-two"]);
});

// ── The whole app ──
let close = () => {};
afterEach(() => close());

async function mount(opts: { runtime?: Record<string, unknown>; width?: number; height?: number; projects?: boolean } = {}) {
  const state = createAppState();
  const { store, ui } = state;
  for (const h of [mac, ryzen]) {
    store.actions.addHost({ id: h.hostId, label: h.label, url: `ws://${h.hostId}/ws` });
    store.actions.setConnection(h.hostId, { status: "connected" });
    store.actions.setProjects(h.hostId, opts.projects === false ? [] : Object.values(h.projects));
    store.actions.setWorkspaces(h.hostId, opts.projects === false ? [] : Object.values(h.workspaces));
  }
  if (opts.projects !== false) ui.actions.selectWorkspace("mac", "m1");
  ui.actions.setFocus("sidebar");
  const calls: [string, string, ...unknown[]][] = [];
  state.runtimes.setDefaultHost = () => {};
  state.runtimes.get = (host) => {
    const log = (name: string, result: unknown) => async (...args: unknown[]) => (calls.push([host, name, ...args]), typeof result === "function" ? result(...args) : result);
    return {
      openTimeline: () => () => {}, loadChanges: async () => {}, listDir: async () => {}, mentionFiles: async () => [],
      canClone: () => true, home: async () => "/home/me", listDirs: async (dir: string) => { if (dir.includes("missing")) throw new Error("ENOENT"); return ["alpha", "alpine", "beta"]; },
      branches: async (_: string, q = "") => ({ branches: [{ name: "main", remote: true }, { name: "dev", remote: true }, { name: "mine-only", remote: false }, ...(q === "rare" ? [{ name: "rare-branch", remote: true }] : [])], main: "main" }),
      pullRequests: async () => [{ number: 12, title: "Fix login", head: "fix-login", forge: "github" }],
      worktrees: async () => [{ path: "/wt/one", branch: "dev" }],
      providers: async () => ({ entries: [{ provider: "claude", label: "Claude", modes: [{ id: "ask", label: "Always ask" }, { id: "auto", label: "Auto" }] }, { provider: "codex", label: "Codex", modes: [] }] }),
      listModels: async (p: string) => ({ models: p === "claude" ? [{ id: "opus", label: "Opus", thinkingOptions: [{ id: "high", label: "High" }], defaultThinkingOptionId: "high" }, { id: "haiku", label: "Haiku" }] : [{ id: "gpt", label: "GPT" }] }),
      searchRepositories: async (q: string) => ({ repos: [{ repo: `me/${q}-kit`, address: `git@github.com:me/${q}-kit.git`, description: "A kit", isPrivate: true }] }),
      cloneRepository: log("clone", { projectId: "new", path: "/cloned" }), openFolder: log("openFolder", { id: "w-folder" }), createWorkspace: log("createWorkspace", "w-new"),
      createAgent: log("createAgent", { id: "a-new" }), createTerminal: log("createTerminal", "t-new"),
      attachTerminal: async () => ({ write: () => {}, resize: () => {} }),
      ...opts.runtime,
    } as unknown as HostRuntime;
  };
  const t = await testRender(<AppRoot state={state} />, { width: opts.width ?? 120, height: opts.height ?? 34 });
  close = () => t.renderer.destroy();
  const settle = async (n = 3) => {
    for (let i = 0; i < n; i++) {
      await Bun.sleep(15);
      await t.renderOnce();
    }
  };
  const press = async (...keys: string[]) => {
    for (const k of keys) {
      if (k === "Enter") t.mockInput.pressEnter();
      else if (k === "Esc") { t.mockInput.pressEscape(); await Bun.sleep(60); }
      else if (k === "Tab") t.mockInput.pressTab();
      else if (["up", "down", "left", "right"].includes(k)) t.mockInput.pressArrow(k as "up");
      else if (k.startsWith("^")) t.mockInput.pressKey(k.slice(1), { ctrl: true });
      else await t.mockInput.typeText(k);
      await settle(2);
    }
    await settle();
  };
  const click = async (id: string) => {
    const el = t.renderer.root.findDescendantById(id)!;
    expect([id, !!el]).toEqual([id, true]);
    await t.mockMouse.click(el.x + el.width - 1, el.y);
    await settle();
  };
  /** What a row says. */
  const row = (id: string) => {
    const el = t.renderer.root.findDescendantById(`row-${id}`);
    return el ? t.captureCharFrame().split("\n")[el.y]!.slice(el.x, el.x + el.width).replace(/[‹›▾▌]/g, " ").replace(/\s+/g, " ").trim() : null;
  };
  /** Moves to a row with the arrows, as you would. */
  const to = async (id: string) => {
    for (let i = 0; i < 16; i++) {
      const el = t.renderer.root.findDescendantById(`row-${id}`);
      const line = el ? t.captureCharFrame().split("\n")[id === "message" ? el.y - 1 : el.y]! : "";
      if (el && line.slice(el.x, el.x + 3).includes("▌")) return;
      await press("down");
    }
    throw new Error(`no row ${id}`);
  };
  await settle();
  return { state, ui, store, t, press, click, row, to, settle, calls, made: () => calls.filter(([, n]) => ["clone", "openFolder", "createWorkspace", "createAgent", "createTerminal"].includes(n)), frame: () => t.captureCharFrame() };
}

test("N opens the form for the project under the cursor, and Create starts an agent in a new worktree", async () => {
  const c = await mount();
  c.ui.actions.setCursor("mac:ws:m1");
  await c.press("N");
  expect([c.row("project"), c.row("host"), c.row("workIn"), c.row("start"), c.row("agent"), c.row("model"), c.row("mode"), c.row("thinking")]).toEqual([
    "Project app", "Host Mac Mini", "Work in new worktree", "From main", "Agent Claude", "Model Opus", "Agent mode Always ask", "Thinking High model default"]);
  await c.to("name");
  await c.press("my thing");
  await c.to("mode");
  await c.press("right");
  await c.to("message");
  await c.press("Do the work", "Enter");
  expect(c.made()).toEqual([
    ["mac", "createWorkspace", expect.objectContaining({ place: { projectId: "app", path: "/Users/me/repo/app" }, workIn: "worktree", name: "my-thing", message: "Do the work" })],
    ["mac", "createAgent", { workspaceId: "w-new", config: { provider: "claude/opus", modeId: "auto", thinkingOptionId: "high" }, prompt: "Do the work" }],
  ]);
  const u = c.ui.getState();
  expect([u.modal, u.newWorkspace, u.selectedWorkspace.mac, u.tabs["mac:w-new"]?.active, u.focus]).toEqual([null, null, "w-new", "a-new", "main"]);
});

test("another host: the project is cloned there first, and only its remote branches are offered", async () => {
  const c = await mount();
  await c.press("N");
  await c.to("host");
  await c.press("Enter");
  expect(c.frame()).toContain("will be cloned here");
  await c.press("ryzen", "Enter");
  expect(c.row("into")).toBe("Clone into /home/me");
  await c.to("start");
  await c.press("Enter");
  expect(c.frame()).toContain("dev");
  expect(c.frame()).not.toContain("mine-only");
  await c.press("Esc");
  await c.to("open");
  await c.press("right", "^s");
  expect(c.made()).toEqual([
    ["ryzen", "clone", "git@github.com:me/App.git", "/home/me"],
    ["ryzen", "createWorkspace", expect.objectContaining({ place: expect.objectContaining({ projectId: "new", path: "/cloned" }) })],
    ["ryzen", "createTerminal", "w-new", undefined],
  ]);
  expect([c.store.getState().activeHostId, c.ui.getState().focus]).toEqual(["ryzen", "terminal"]);
  expect(c.ui.getState().workspaceMemory).toEqual({ into: { ryzen: "/home/me" }, workIn: { [key("app")]: "worktree" }, agent: {} });
});

test("branches and pull requests: a new branch, the branch itself, or the pull request", async () => {
  const c = await mount();
  const pick = async (text: string) => {
    await c.to("start");
    await c.press("Enter", text, "Enter");
  };
  await c.press("N");
  await pick("mine");
  expect([c.row("start"), c.row("branch"), c.row("name")]).toEqual(["From mine-only", "Branch a new one", "Branch name named for you"]);
  await c.to("branch");
  await c.press("right");
  expect([c.row("branch"), c.row("name")]).toEqual(["Branch mine-only itself", null]);
  await pick("dev"); // in a worktree already
  expect([c.row("start"), c.row("branch"), c.row("name")]).toEqual(["From dev checked out already, so a new branch", null, "Branch name named for you"]);
  await c.to("start");
  await c.press("Enter", "rare");
  await Bun.sleep(300);
  await c.settle();
  await c.press("Enter");
  expect(c.row("start")).toBe("From rare-branch"); // found by asking the host
  await pick("login");
  expect([c.row("start"), c.row("branch"), c.row("name")]).toEqual(["From #12 Fix login", null, null]);
  await c.press("^s");
  expect(c.made()[0]![2]).toMatchObject({ start: { kind: "pull", number: 12, forge: "github" }, itself: false });
  expect(c.ui.getState().focus).toBe("composer"); // no message yet, so that comes next
});

test("an existing worktree, and the project directory", async () => {
  const c = await mount();
  await c.press("N");
  await c.to("workIn");
  await c.press("right", "right");
  expect([c.row("workIn"), c.row("existing"), c.row("start")]).toEqual(["Work in existing worktree", "Worktree one dev", null]);
  await c.to("open");
  await c.press("left");
  expect([c.row("open"), c.row("agent")]).toEqual(["Open with nothing", null]);
  await c.press("^s");
  expect(c.made()).toEqual([["mac", "createWorkspace", expect.objectContaining({ workIn: "existing", existing: "/wt/one" })]]);
  c.ui.actions.setFocus("sidebar");
  c.ui.actions.setCursor("mac:ws:m1");
  await c.press("N");
  expect(c.row("workIn")).toBe("Work in new worktree"); // an existing worktree is not remembered
});

test("A adds a folder with one Enter, asks before making one, and ^O offers the rest", async () => {
  const c = await mount();
  await c.press("A", "~/al", "Tab");
  expect(c.frame()).toContain("~/alp");
  await c.press("ha", "Enter");
  expect(c.made()).toEqual([["mac", "openFolder", "/home/me/alpha", false]]);
  expect([c.ui.getState().modal, c.ui.getState().selectedWorkspace.mac]).toEqual([null, "w-folder"]);
  c.calls.length = 0;
  c.ui.actions.setFocus("main");
  await c.press("A", "/tmp/missing", "Enter");
  expect(c.frame()).toContain("does not exist yet");
  expect(c.made()).toEqual([]);
  await c.press("^o");
  expect([c.row("project"), c.row("workIn"), c.row("open")]).toEqual(["Project /tmp/missing new folder", null, "Open with agent"]);
  await c.press("^s");
  expect(c.made().map(([, n, ...a]) => [n, ...a.slice(0, 2)])).toEqual([["openFolder", "/tmp/missing", true], ["createAgent", { workspaceId: "w-folder", config: { provider: "claude/opus", modeId: "ask", thinkingOptionId: "high" } }]]);
});

test("a repository is cloned from a search, or from any git address", async () => {
  const c = await mount();
  await c.press("N");
  c.t.mockInput.pressEnter(); // the project list
  await c.settle();
  await c.press("clone", "Enter", "neat");
  await Bun.sleep(300);
  await c.settle();
  expect(c.frame()).toContain("me/neat-kit");
  await c.press("Enter");
  expect([c.row("project"), c.row("into"), c.row("workIn"), c.row("start")]).toEqual(["Project me/neat-kit to be cloned", "Clone into /Users/me/repo", "Work in project directory", null]);
  await c.to("project");
  await c.press("Enter", "clone", "Enter", "https://gitlab.com/g/tool.git", "Enter");
  await c.press("^s");
  expect(c.made()[0]).toEqual(["mac", "clone", "https://gitlab.com/g/tool.git", "/Users/me/repo"]);
});

test("without gh the list says so, and a typed name still works", async () => {
  const c = await mount({ runtime: { searchRepositories: async () => ({ repos: [], problem: "gh is not signed in on this host" }) } });
  await c.press("N", "Enter", "clone", "Enter", "words");
  await Bun.sleep(300);
  await c.settle();
  expect(c.frame()).toContain("gh is not signed in on this host");
  for (let i = 0; i < 5; i++) c.t.mockInput.pressBackspace();
  await c.press("me/thing", "Enter");
  expect(c.row("project")).toBe("Project me/thing to be cloned");
});

test("Esc hides the work, a failure keeps the form, and the next try goes on from there", async () => {
  let finish: (() => void) | null = null;
  let fail = true;
  const c = await mount({ runtime: { createAgent: async () => { await new Promise<void>((r) => (finish = r)); if (fail) throw new Error("no credit"); return { id: "a-new" }; } } });
  await c.press("N");
  await c.to("message");
  await c.press("a long story", "Enter");
  expect(c.frame()).toContain("Starting the agent…");
  await c.press("Esc");
  expect([c.ui.getState().modal, c.ui.getState().toasts.at(-1)!.text]).toEqual([null, "Still working on it; you will be told when it is ready"]);
  await c.press("N"); // the same form, still working
  expect(c.frame()).toContain("Starting the agent…");
  await c.press("Esc");
  finish!();
  await c.settle();
  expect(c.ui.getState().toasts.at(-1)!.text).toBe("New workspace failed. Starting the agent: no credit · N opens the form again");
  expect(c.ui.getState().selectedWorkspace.mac).toBe("m1");
  await c.press("N");
  expect(c.frame()).toContain("Starting the agent: no credit");
  expect(c.frame()).toContain("a long story");
  fail = false;
  await c.press("^s");
  await c.press("Esc");
  finish!();
  await c.settle();
  expect(c.made().filter(([, n]) => n === "createWorkspace")).toHaveLength(1);
  // Finished behind your back: it says so and leaves you where you are.
  expect([c.ui.getState().toasts.at(-1)!.text, c.ui.getState().selectedWorkspace.mac, c.ui.getState().tabs["mac:w-new"]?.active]).toEqual(["app: the new workspace is ready", "m1", "a-new"]);
});

test("the + buttons, Space g w and n without a workspace", async () => {
  const c = await mount();
  await c.click("sidebar-new");
  expect(c.row("project")).toBe("Project app");
  await c.press("Esc");
  expect(c.ui.getState().newWorkspace).toBeNull();
  await c.click("new:ryzen:srv");
  expect([c.row("project"), c.row("host")]).toEqual(["Project srv", "Host mini-ryzen"]);
  await c.press("Esc");
  c.ui.actions.rememberWorkspace({ workIn: { [key("app")]: "directory" } });
  c.ui.actions.setFocus("main");
  await c.press("N");
  expect(c.row("workIn")).toBe("Work in project directory");
  await c.press("Esc", " ", "g", "w");
  expect(c.row("workIn")).toBe("Work in new worktree");
  await c.press("Esc");

  const empty = await mount({ projects: false });
  await empty.press("n");
  expect(empty.frame()).toContain("Add a folder");
  await empty.press("/srv/x", "Enter");
  expect([empty.row("project"), empty.row("open")]).toEqual(["Project /srv/x", "Open with agent"]);
});

test("a long error can be read in full, on a narrow screen too", async () => {
  const error = "fatal: could not read from remote repository. Please make sure you have the correct access rights";
  const c = await mount({ width: 46, height: 40, runtime: { createWorkspace: async () => { throw new Error(error); } } });
  c.ui.actions.setFocus("main");
  await c.press("N", "^s");
  expect(c.frame().replace(/[^\w.:]+/g, " ")).toContain(error.replace(/[^\w.:]+/g, " "));
  expect(c.row("create")).toStartWith("Create");
});

test("it fits a small terminal, with the focused row always in view", async () => {
  const c = await mount({ width: 70, height: 20 });
  await c.press("N");
  for (const id of ["thinking", "project", "message"]) {
    await c.to(id);
    expect([id, c.row("create")!.startsWith("Create")]).toEqual([id, true]); // always there to press
  }
});

test("trying again after a clone goes on in the worktree that was made, now that the host has the project", async () => {
  let fail = true;
  const c = await mount({ runtime: {
    cloneRepository: async () => {
      c.store.actions.setProjects("ryzen", [...Object.values(ryzen.projects), git("app2", "/cloned/app", "remote:github.com/me/app")]);
      return { projectId: "app2", path: "/cloned/app" };
    },
    createAgent: async () => { if (fail) throw new Error("no credit"); return { id: "a-new" }; },
  } });
  await c.press("N");
  await c.to("host");
  await c.press("Enter", "ryzen", "Enter", "^s");
  expect(c.frame()).toContain("no credit");
  expect(c.row("into")).toBeNull(); // nothing left to clone
  fail = false;
  await c.press("^s");
  expect(c.ui.getState().modal).toBeNull();
  expect(c.made().filter(([, n]) => n === "createWorkspace")).toHaveLength(1);
});

test("trying again does not take the branch's own new worktree for somebody else's", async () => {
  let fail = true;
  const trees = [{ path: "/wt/one", branch: "dev" }];
  const c = await mount({ runtime: {
    worktrees: async () => [...trees],
    createWorkspace: async (o: unknown) => {
      c.calls.push(["mac", "createWorkspace", o]);
      trees.push({ path: "/wt/mine", branch: "mine-only" });
      c.store.actions.setWorkspaces("mac", [...Object.values(mac.workspaces), ws("w-new", "app", "/wt/mine")]);
      return "w-new";
    },
    createAgent: async () => { if (fail) { c.ui.actions.closeModal(); throw new Error("no credit"); } return { id: "a-new" }; },
  } });
  await c.press("N");
  await c.to("start");
  await c.press("Enter", "mine", "Enter");
  await c.to("branch");
  await c.press("right", "^s");
  c.ui.actions.setFocus("sidebar");
  await c.press("N"); // looks the worktrees up again
  expect(c.frame()).toContain("no credit");
  expect(c.row("branch")).toBe("Branch mine-only itself");
  fail = false;
  await c.press("^s");
  expect(c.made().filter(([, n]) => n === "createWorkspace")).toHaveLength(1);
});

test("the model from Settings is used even when the list of models has not arrived", async () => {
  const c = await mount({ runtime: { listModels: () => new Promise(() => {}) } });
  c.state.settings.actions.update({ agentDefaults: { provider: "claude", model: "haiku" } });
  await c.press("N", "^s");
  expect(c.made().at(-1)).toEqual(["mac", "createAgent", { workspaceId: "w-new", config: { provider: "claude/haiku", modeId: "ask" } }]);
});

test("creating before the agents are known says to wait, not that there are none", async () => {
  const c = await mount({ runtime: { providers: () => new Promise(() => {}) } });
  await c.press("N", "^s");
  expect(c.frame()).toContain("Still looking for agents");
  expect(c.made()).toEqual([]);
});

test("a folder is never added on another host than the one it was picked on", async () => {
  const c = await mount();
  await c.press("A", "/srv/x");
  c.store.actions.setConnection("mac", { status: "connecting" } as never);
  await c.settle();
  await c.press("Enter");
  expect(c.made().map(([host]) => host)).not.toContain("ryzen");
});

test("Up and Down in Add a folder change the host, keeping what was typed", async () => {
  const c = await mount();
  await c.press("A", "~/alpha");
  expect(c.frame()).toMatch(/Host +Mac Mini/);
  await c.press("down");
  expect(c.frame()).toMatch(/Host +mini-ryzen/);
  expect(c.frame()).toContain("~/alpha");
  await c.press("Enter");
  expect(c.made()).toEqual([["ryzen", "openFolder", "/home/me/alpha", false]]);
  expect(c.store.getState().activeHostId).toBe("ryzen");
});

test("changing the host in Add a folder and going back leaves the form on its host", async () => {
  const c = await mount();
  c.ui.actions.setCursor("mac:ws:m1");
  await c.press("N", "Enter");
  await c.press("Add a folder", "Enter", "down");
  expect(c.frame()).toMatch(/Host +mini-ryzen/);
  await c.press("Esc");
  expect(c.row("host")).toBe("Host Mac Mini");
});

test("an answer from the host before does not add the folder", async () => {
  let answer = () => {};
  const c = await mount({ runtime: { listDirs: () => new Promise<string[]>((r) => { answer = () => r([]); }) } });
  await c.press("A", "/srv/x", "Enter", "down");
  answer();
  await c.settle();
  expect(c.made()).toEqual([]);
});

/** This machine's own host, whose Paseo does not run. */
const addLocal = (c: Awaited<ReturnType<typeof mount>>) => {
  c.store.actions.addHost({ id: "local", label: "local", url: "ws://127.0.0.1:6767/ws" });
  c.store.actions.setConnection("local", { status: "disconnected", error: "connection refused" });
};

test("a host that is not connected can be chosen, and says what it needs", async () => {
  const c = await mount();
  addLocal(c);
  c.ui.actions.setCursor("mac:ws:m1");
  await c.press("N");
  await c.to("host");
  await c.press("left");
  expect(c.row("host")).toBe("Host local not connected");
  expect(c.frame()).toContain("local is not connected (connection refused)");
  expect(c.frame()).toContain("which vaseo can set up for you");
  expect(c.frame()).toContain("Set up Paseo…");
  // Once it is up, the same form goes on.
  c.store.actions.setConnection("local", { status: "connected" });
  await c.settle();
  expect(c.row("host")).toBe("Host local app will be cloned here");
  expect(c.frame()).not.toContain("Set up Paseo…");
  await c.press("^s");
  expect(c.made().map(([host, what]) => [host, what])).toEqual([["local", "clone"], ["local", "createWorkspace"], ["local", "createAgent"]]);
});

test("the list of hosts lets one be chosen that is not connected", async () => {
  const c = await mount();
  addLocal(c);
  c.ui.actions.setCursor("mac:ws:m1");
  await c.press("N");
  await c.to("host");
  await c.press("Enter", "local", "Enter");
  expect(c.row("host")).toBe("Host local not connected");
});

test("Add a folder offers a host that is not connected, and adds nothing there", async () => {
  const c = await mount();
  addLocal(c);
  await c.press("A", "/srv/x", "up");
  expect(c.frame()).toMatch(/Host +local/);
  expect(c.frame()).toContain("⏎ set up Paseo");
  expect(c.made()).toEqual([]);
});

test("Space g w keeps to a new worktree when the project is still to be chosen", async () => {
  const c = await mount();
  c.ui.actions.rememberWorkspace({ workIn: { [key("app")]: "directory" } });
  c.ui.setState({ selectedWorkspace: {} });
  c.ui.actions.setFocus("main");
  await c.press(" ", "g", "w");
  await c.press("app", "Enter");
  expect([c.row("project"), c.row("workIn")]).toEqual(["Project app", "Work in new worktree"]);
});
