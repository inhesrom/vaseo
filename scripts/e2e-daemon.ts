/**
 * Checks the parts that talk to Paseo against a real daemon. Use a throwaway one, never your own:
 *
 *   E2E_URL=ws://127.0.0.1:6799/ws E2E_PASSWORD=… bun scripts/e2e-daemon.ts
 *
 * It creates a git repository in a temporary folder, worktrees and terminals. No agent is started.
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

// ── Worktrees ──
const project = a.host().workspaces[ws]!.projectId!;
const from = await a.rt().branches(repo);
check("branches are offered, with a default", [from.branches.includes("main"), from.default], [true, "main"]);
const make = async (branch: string) => {
  const made = await a.rt().createWorktree({ projectId: project, cwd: repo, base: "main", branch });
  await until("worktree", () => a.host().workspaces[made.workspaceId]);
  const dir = a.host().workspaces[made.workspaceId]!.workspaceDirectory!;
  await until("its folder", () => existsSync(join(dir, "cart.ts")));
  return { id: made.workspaceId, dir };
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
