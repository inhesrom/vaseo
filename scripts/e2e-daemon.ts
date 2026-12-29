/**
 * Checks the parts that talk to Paseo against a real daemon. Use a throwaway one, never your own:
 *
 *   E2E_URL=ws://127.0.0.1:6799/ws E2E_PASSWORD=… bun scripts/e2e-daemon.ts
 *
 * It creates a git repository in a temporary folder, worktrees and terminals. No agent is started.
 * With E2E_HOME=<the daemon's home folder, a throwaway too> it also archives and deletes agents, made of
 * Claude sessions that it makes up; that needs the claude program there, and asks no model anything.
 * With E2E_CLONE=owner/name (a small public repository with open pull requests) it also clones that.
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAppState } from "../src/app-root";
import { parseDoc, writeDoc } from "../src/sync";

const url = process.env.E2E_URL;
const password = process.env.E2E_PASSWORD;
if (!url || !password || url.includes(":6767")) throw new Error("Set E2E_URL and E2E_PASSWORD to a throwaway daemon (not port 6767)");

let failed = 0;
const check = (name: string, got: unknown, want: unknown = true) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`}`);
};
const until = async (what: string, fn: () => unknown, ms = 15_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await Bun.sleep(50);
  }
  console.log(`     (gave up waiting for: ${what})`);
  return false;
};
const git = (cwd: string, ...args: string[]) => {
  const p = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd });
  if (p.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${p.stderr.toString()}`);
  return p.stdout.toString().trim();
};
const client = (pw?: string) => {
  const s = createAppState({ hostsFile: { defaultHostId: "h", hosts: [{ id: "h", label: "e2e", url, password: pw }] } });
  s.runtimes.start("h");
  return { ...s, host: () => s.store.getState().hosts.h!, rt: () => s.runtimes.get("h")! };
};
const error = (c: ReturnType<typeof client>) => {
  const x = c.host().connection;
  return x.status === "disconnected" ? x.error : undefined;
};

// ── Signing in ──
const none = client();
await until("a refusal", () => error(none));
check("no password is refused, in words the sign-in form recognises", /password/i.test(error(none) ?? ""));
await none.runtimes.setPassword("h", "wrong");
await until("a refusal", () => /incorrect/i.test(error(none) ?? ""));
check("a wrong password is refused as wrong", /incorrect/i.test(error(none) ?? ""));
await none.runtimes.setPassword("h", password);
check("the right one connects", await until("connection", () => none.host().connection.status === "connected"));
const a = none;
const b = client(password);
check("lists load", await until("lists", () => [a, b].every((c) => Object.values(c.host().loaded).every(Boolean))));
check("the daemon's version is known", /^\d+\.\d+/.test(a.host().serverVersion ?? ""));
console.log(`     daemon ${a.host().serverVersion}`);

// ── A project ──
const repo = join(realpathSync(mkdtempSync(join(tmpdir(), "vaseo-e2e-"))), "shop");
mkdirSync(repo);
git(repo, "init", "-b", "main");
writeFileSync(join(repo, "cart.ts"), "export const total = 1;\nconst needle = 'find me';\n");
git(repo, "add", ".");
git(repo, "commit", "-m", "first");
const ws = (await a.rt().openFolder(repo)).id;
check("a folder opens as a workspace, on both clients", await until("workspace", () => a.host().workspaces[ws] && b.host().workspaces[ws]));

// ── Terminals ──
const read = async (c: typeof a, id: string) => {
  const out = { text: "", ended: false };
  const stop = new AbortController();
  const take = (d: Uint8Array) => (out.text += new TextDecoder().decode(d));
  const session = await c.rt().attachTerminal(id, { cols: 90, rows: 20 }, (e) => {
    if (e.type === "output") take(e.data);
    else if (e.replay.type === "data") take(e.replay.data);
  }, () => void (out.ended = true), stop.signal);
  return { out, session, stop };
};
const term = await a.rt().createTerminal(ws);
check("a terminal started by one client shows up on the other", await until("terminal", () => b.host().terminals[term]?.workspaceId === ws));
const [ta, tb] = [await read(a, term), await read(b, term)];
ta.session.write("echo one-$((40+2))\r");
check("both see what is typed in it", await until("output", () => ta.out.text.includes("one-42") && tb.out.text.includes("one-42")));
tb.session.resize(61, 17, "claim");
await Bun.sleep(300);
tb.session.write("stty size\r");
check("the client that claims the size sets it", await until("size", () => /17 61/.test(tb.out.text)));
ta.session.resize(90, 20, "update");
await Bun.sleep(300);
tb.session.write("clear; stty size; echo done\r");
await until("size", () => tb.out.text.split("done").length > 2);
check("and one that does not own it cannot take it by accident", !/20 90/.test(tb.out.text.slice(tb.out.text.lastIndexOf("17 61"))));
await b.rt().killTerminal(term);
check("closing it for good ends it everywhere", await until("end", () => !a.host().terminals[term] && ta.out.ended));

const { grepFiles } = await import("../src/keyboard/commands");
a.ui.actions.selectWorkspace("h", ws);
await grepFiles({ ...a, quit() {} }, "find me");
await until("its terminal", () => Object.values(a.host().terminals).some((t) => t.workspaceId === ws));
const grep = Object.values(a.host().terminals).find((t) => t.workspaceId === ws)!;
const tg = await read(a, grep.id);
check("searching files shows the match", await until("match", () => /needle/.test(tg.out.text)));
await a.rt().killTerminal(grep.id);

// ── Files and changes ──
const file = await a.rt().readFile(ws, "cart.ts");
check("files can be read", file.kind === "text" && file.text.includes("needle"));
check("file names can be listed", (await a.rt().mentionFiles(ws)).includes("cart.ts"));
writeFileSync(join(repo, "cart.ts"), "export const total = 2;\nconst needle = 'find me';\n");
await a.rt().loadChanges(ws, { mode: "uncommitted", pr: true });
const changes = a.store.getState().changes[`h:${ws}`]!;
check("changes show up with their counts", changes.files.map((f) => [f.path, f.additions, f.deletions]), [["cart.ts", 1, 1]]);
git(repo, "checkout", "cart.ts");

// ── A comparison over the daemon's 2 MB ──
{
  const big = join(repo, "..", "big");
  mkdirSync(big);
  const text = (name: string, n = 60) => Array.from({ length: n }, (_, i) => `const ${name}_${i} = ${i};\n`).join("");
  const put = (name: string, content: string) => writeFileSync(join(big, name), content);
  const commit = (message: string) => (git(big, "add", "-A"), git(big, "commit", "-m", message));
  git(big, "init", "-b", "main");
  for (const f of ["z-once.ts", "z-twice.ts", "z-gone.ts", "z-dirty.ts", "z-merged.ts"]) put(f, text("old"));
  commit("first");
  git(big, "checkout", "-b", "feature");
  // Large ones until it is nearly full, then small ones until nothing fits.
  for (let i = 0; i < 45; i++) put(`a-filler-${i}.ts`, text(`filler_${i}`, 2_000));
  for (let i = 0; i < 250; i++) put(`b-filler-${i}.ts`, text(`small_${i}`, 12));
  put("z-new.ts", text("fresh", 503));
  put("z-once.ts", text("old").replace("old_30 = 30", "old_30 = 'once'"));
  put("z-twice.ts", `// top\n${text("old")}`);
  put("z-dirty.ts", text("old").replace("old_9 = 9", "old_9 = 'committed'"));
  put("z-merged.ts", text("old").replace("old_55 = 55", "old_55 = 'feature'"));
  git(big, "rm", "-q", "z-gone.ts");
  commit("second");
  put("z-twice.ts", `// top\n${text("old").replace("old_50 = 50", "old_50 = 'twice'")}// end\n`);
  commit("third");
  // Both sides changed this one: taking the merge back as if the branch had done it would be wrong.
  git(big, "checkout", "-q", "main");
  put("z-merged.ts", text("old").replace("old_2 = 2", "old_2 = 'main'"));
  commit("on main");
  git(big, "checkout", "-q", "feature");
  git(big, "merge", "-q", "--no-edit", "main");
  put("z-dirty.ts", `// not committed\n${text("old").replace("old_9 = 9", "old_9 = 'committed'")}`);
  const id = (await a.rt().openFolder(big)).id;
  await until("workspace", () => a.host().workspaces[id]);
  for (const mode of ["base", "all"] as const) {
    await a.rt().loadChanges(id, { mode });
    const files = () => a.store.getState().changes[`h:${id}`]!.files;
    const left = files().filter((f) => f.status === "too_large").map((f) => f.path).filter((f) => f.startsWith("z-"));
    check(`${mode}: the daemon leaves out files that are small themselves`, left, ["z-dirty.ts", "z-gone.ts", "z-merged.ts", "z-new.ts", "z-once.ts", "z-twice.ts"]);
    const began = performance.now();
    await Promise.all(left.map((path) => a.rt().loadFileDiff(id, path)));
    console.log(`     ${left.length} left out (${left.join(" ")}), worked out in ${Math.round(performance.now() - began)} ms`);
    const against = mode === "base" ? ["main", "HEAD"] : ["main"];
    for (const path of left) {
      const wanted = git(big, "diff", ...against, "--", path).split("\n").filter((l) => /^[ +-]/.test(l) && !/^(---|\+\+\+) /.test(l));
      const got = files().find((f) => f.path === path)!.hunks.flatMap((h) => h.lines.filter((l) => l.type !== "header").map((l) => `${l.type === "add" ? "+" : l.type === "remove" ? "-" : " "}${l.content}`));
      if (path === "z-merged.ts" && !got.length) {
        check(`${mode}: ${path} is left out rather than wrong`, files().find((f) => f.path === path)!.status, "too_large");
        continue;
      }
      check(`${mode}: ${path} is what git says`, got.length > 0 && got.join("\n").trimEnd() === wanted.join("\n").trimEnd());
    }
  }
}

// ── Archiving, and deleting what was archived long ago ──
if (process.env.E2E_HOME) {
  const { archiveAgent } = await import("../src/ui/workspace/close-tab");
  const { cleanArchive, startArchiveCleanup } = await import("../src/archive-cleanup");
  const sessions = join(process.env.E2E_HOME, ".claude", "projects", repo.replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(sessions, { recursive: true });
  const agents: string[] = [];
  for (const name of ["one", "two", "kept"]) {
    const sessionId = crypto.randomUUID();
    const at = new Date().toISOString();
    const said = (type: "user" | "assistant", content: unknown, parentUuid: string | null, uuid: string) =>
      JSON.stringify({ parentUuid, isSidechain: false, userType: "external", cwd: repo, sessionId, version: "2.0.0", type, message: { role: type, content }, uuid, timestamp: at });
    const [q, r] = [crypto.randomUUID(), crypto.randomUUID()];
    writeFileSync(join(sessions, `${sessionId}.jsonl`), `${said("user", `Question ${name}`, null, q)}\n${said("assistant", [{ type: "text", text: `Answer ${name}` }], q, r)}\n`);
    agents.push((await a.rt().importSession({ providerId: "claude", providerHandleId: sessionId, cwd: repo } as never, { workspaceId: ws })).id);
  }
  const [one, two, kept] = agents as [string, string, string];
  const listed = async () => (await a.rt().listAgentsForDeletion()).agents.filter((x) => agents.includes(x.id));
  const open = (c: typeof a) => agents.filter((id) => c.host().agents[id] && !c.host().agents[id]!.archivedAt);
  check("three agents, on both clients", await until("agents", () => open(b).length === 3));
  await archiveAgent(a, "h", one);
  await archiveAgent(a, "h", two);
  check("closing a tab archives its agent, for the other client too", [open(a), await until("update", () => open(b).length === 1)], [[kept], true]);
  check("the archive still has them", (await listed()).filter((x) => x.archivedAt).map((x) => x.id).sort(), [one, two].sort());
  await cleanArchive(a, "h");
  check("nothing that was just archived is deleted", (await listed()).length, 3);
  const { now } = Date;
  Date.now = () => now() + 8 * 86_400_000;
  try {
    const stop = startArchiveCleanup(b, { settle: 10, every: 100_000 });
    await Bun.sleep(1500);
    check("a client that was not told it may deletes nothing", (await listed()).length, 3);
    stop();
    const stopA = startArchiveCleanup(a, { settle: 10, every: 100_000 });
    check("after 8 days the one that may deletes the archived ones, and only those", [await (async () => { for (let i = 0; i < 50; i++) { if ((await listed()).length === 1) return true; await Bun.sleep(100); } return false; })(), (await listed()).map((x) => x.id)], [true, [kept]]);
    stopA();
  } finally {
    Date.now = now;
  }
  await a.rt().delete(kept);
}

// ── Worktrees ──
const project = a.host().workspaces[ws]!.projectId!;
const from = await a.rt().branches(repo);
check("branches are offered, with a default", [from.branches.some((x) => x.name === "main"), from.main], [true, "main"]);
const make = async (branch: string) => {
  const id = await a.rt().createWorkspace({ place: { projectId: project, path: repo }, workIn: "worktree", start: { kind: "branch", name: "main" }, itself: false, name: branch });
  await until("worktree", () => a.host().workspaces[id]);
  const dir = a.host().workspaces[id]!.workspaceDirectory!;
  await until("its folder", () => existsSync(join(dir, "cart.ts")));
  return { id, dir };
};
const clean = await make("clean-one");
check("a worktree is cut on its own branch", [existsSync(join(clean.dir, "cart.ts")), git(clean.dir, "branch", "--show-current")], [true, "clean-one"]);
check("a clean one has nothing to lose", await a.rt().archiveRisk(clean.id), null);
check("and is archived", [(await a.rt().archiveWorkspace(clean.id)).kept ?? null, await until("gone", () => !b.host().workspaces[clean.id])], [null, true]);

const dirty = await make("dirty-one");
writeFileSync(join(dirty.dir, "precious.txt"), "not committed");
writeFileSync(join(dirty.dir, "cart.ts"), "changed\n");
check("unsaved work is noticed", /uncommitted/.test((await a.rt().archiveRisk(dirty.id)) ?? ""));
const result = await a.rt().archiveWorkspace(dirty.id).then((r) => (r.kept ? "kept" : "archived"), () => "refused");
console.log(`     archiving over unsaved work: ${result}`);
check("archiving without force does not lose it", existsSync(join(dirty.dir, "precious.txt")));

const again = await a.rt().createWorkspace({ place: { projectId: project, path: repo }, workIn: "existing", existing: dirty.dir, start: null, itself: false });
check("a worktree that exists gets another workspace", [again !== dirty.id, await until("it", () => a.host().workspaces[again]?.workspaceDirectory === dirty.dir)], [true, true]);
check("worktrees are listed with their branch", (await a.rt().worktrees(repo)).some((w) => w.branch === "dirty-one"));
git(repo, "branch", "spare");
const itself = await a.rt().createWorkspace({ place: { projectId: project, path: repo }, workIn: "worktree", start: { kind: "branch", name: "spare" }, itself: true });
await until("it", () => a.host().workspaces[itself]?.workspaceDirectory);
check("a branch can be worked on itself", git(a.host().workspaces[itself]!.workspaceDirectory!, "branch", "--show-current"), "spare");
check("the host's own home folder is known", (await a.rt().home()).startsWith("/"));

if (process.env.E2E_CLONE) {
  const into = join(realpathSync(mkdtempSync(join(tmpdir(), "vaseo-clone-"))), "made", "here");
  const cloned = await a.rt().cloneRepository(process.env.E2E_CLONE, into);
  check("a repository is cloned, into a folder made for it", [cloned.path, existsSync(join(cloned.path, ".git"))], [join(into, process.env.E2E_CLONE.split("/")[1]!), true]);
  check("cloning over it is refused", await a.rt().cloneRepository(process.env.E2E_CLONE, into).then(() => "", (e: Error) => /exists/.test(e.message)));
  const [pull] = await a.rt().pullRequests(cloned.path);
  check("its pull requests are offered", !!pull?.title);
  const id = await a.rt().createWorkspace({ place: { projectId: cloned.projectId, path: cloned.path }, workIn: "worktree", start: { kind: "pull", ...pull! }, itself: false });
  await until("its worktree", () => a.host().workspaces[id]?.workspaceDirectory);
  check("one is checked out in its own worktree", a.host().workspaces[id]?.workspaceKind, "worktree");
}

// ── Synced settings ──
const f = a.rt().syncFile();
const old = await f.read(); // null on a fresh daemon
console.log(`     settings file ${old ? "left by an earlier run" : "not there yet"}`);
check("the settings file can be written", await f.write(writeDoc({ theme: { v: "nord", at: 1 } }), old));
const [ra, rb] = [(await f.read())!, (await b.rt().syncFile().read())!];
check("and read by another device", parseDoc(rb.text), { theme: { v: "nord", at: 1 } });
check("the first of two writers wins", [await f.write(writeDoc({ theme: { v: "a", at: 2 } }), ra), await b.rt().syncFile().write(writeDoc({ theme: { v: "b", at: 2 } }), rb)], [true, false]);
check("nothing is lost", parseDoc((await f.read())!.text), { theme: { v: "a", at: 2 } });

await Promise.all([a, b].map((c) => c.runtimes.disposeAll()));
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
