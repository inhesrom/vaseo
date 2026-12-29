import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { merge, parseDoc, snapshot, travels, writeDoc, type SyncDoc } from "../src/sync";
import { sanitizeTheme } from "../src/theme/theme";
import { THEMES } from "../src/theme/themes";

test("the newest change of each setting wins, one by one", () => {
  const a: SyncDoc = { theme: { v: "nord", at: 10 }, sidebar: { v: "wide", at: 30 } };
  const b: SyncDoc = { theme: { v: "dracula", at: 20 }, sidebar: { v: "narrow", at: 5 }, keymap: { v: {}, at: 1 } };
  expect(merge(a, b)).toEqual({ theme: { v: "dracula", at: 20 }, sidebar: { v: "wide", at: 30 }, keymap: { v: {}, at: 1 } });
  expect(merge(a, b)).toEqual(merge(merge(a, b), b));
});

test("only what changed gets a new time, and a removed host leaves a mark", () => {
  const known: SyncDoc = { theme: { v: "nord", at: 1 }, "host:wss://b/ws": { v: { label: "b" }, at: 1 } };
  expect(snapshot(known, { theme: "nord", "host:wss://b/ws": { label: "b" } }, 9)).toEqual(known);
  expect(snapshot(known, { theme: "dracula" }, 9)).toEqual({ theme: { v: "dracula", at: 9 }, "host:wss://b/ws": { at: 9 } });
});

test("a broken file is treated as empty, and local addresses stay home", () => {
  expect(parseDoc("{ nope")).toEqual({});
  expect(parseDoc('{"values":{"theme":{"v":"nord","at":"soon"},"ok":{"v":1,"at":2}}}')).toEqual({ ok: { v: 1, at: 2 } });
  expect(parseDoc(writeDoc({ b: { v: 1, at: 1 }, a: { at: 2 } }))).toEqual({ a: { at: 2 }, b: { v: 1, at: 1 } });
  expect([travels("ws://127.0.0.1:6767/ws"), travels("ws://localhost:1/ws"), travels("wss://mac.x.ts.net/ws")]).toEqual([false, false, true]);
});

test("a theme from elsewhere must be all colours", () => {
  const good = { ...THEMES[0] };
  expect(sanitizeTheme(good)?.name).toBe("catppuccin-mocha");
  expect(sanitizeTheme({ ...good, bg: "url(x)" })).toBeNull();
  expect(sanitizeTheme({ name: "half", bg: "#000" })).toBeNull();
});

/** Runs one device in its own process, with its own config folder, against a file in `shared`. */
async function device(shared: string, script: string, synced?: SyncDoc): Promise<unknown> {
  const dir = mkdtempSync(join(tmpdir(), "vaseo-dev-"));
  if (synced) await Bun.write(join(dir, "sync-state.json"), writeDoc(synced));
  const code = `
    import { existsSync, readFileSync, writeFileSync } from "node:fs";
    import { createAppState } from "./src/app-root";
    import { startSync } from "./src/sync";
    const file = ${JSON.stringify(shared)};
    const s = createAppState({ persist: true, hostsFile: { defaultHostId: "local", hosts: [{ id: "local", label: "local", url: "ws://127.0.0.1:9/ws" }] } });
    s.runtimes.start = () => {}; // no real connections
    s.store.actions.addHost({ id: "local", label: "local", url: "ws://127.0.0.1:9/ws" });
    s.runtimes.ensure = (h) => s.store.actions.addHost(h);
    s.runtimes.syncFile = () => ({
      read: async () => (existsSync(file) ? { text: readFileSync(file, "utf8"), modifiedAt: readFileSync(file, "utf8") } : null),
      write: async (text, over) => {
        const now = existsSync(file) ? readFileSync(file, "utf8") : undefined;
        if (now !== over?.modifiedAt) return false;
        writeFileSync(file, text);
        return true;
      },
    });
    const stop = startSync(s);
    const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));
    const online = async () => { s.store.actions.setConnection("local", { status: "connected" }); await settle(); };
    const out = await (async () => { ${script} })();
    stop();
    console.log("RESULT" + JSON.stringify(out ?? null));
    process.exit(0);`;
  const p = Bun.spawn([process.execPath, "-e", code], { cwd: join(import.meta.dir, ".."), env: { ...process.env, VASEO_CONFIG_DIR: dir }, stderr: "pipe" });
  const text = await new Response(p.stdout).text();
  rmSync(dir, { recursive: true, force: true });
  if (!text.includes("RESULT")) throw new Error(await new Response(p.stderr).text());
  return JSON.parse(text.slice(text.indexOf("RESULT") + 6));
}

test("a second device picks up theme, keys and hosts, and never a password", async () => {
  const shared = join(mkdtempSync(join(tmpdir(), "vaseo-shared-")), "sync.json");
  await device(shared, `
    s.settings.actions.update({ theme: "nord", terminalShell: "fish", keymap: { "win.vsplit": ["space |"] } });
    s.runtimes.addHost({ id: "box", label: "devbox", url: "wss://box.x.ts.net/ws", password: "s3cret" });
    await online();`);
  const written = await Bun.file(shared).text();
  expect(written).not.toContain("s3cret");
  expect(written).not.toContain("127.0.0.1");
  expect(written).not.toContain("fish");
  // A fresh device: its defaults must not overwrite what was chosen.
  const got = await device(shared, `await online(); const x = s.settings.getState().settings; return [x.theme, x.keymap, s.runtimes.hosts().map((h) => [h.label, h.url, h.password ?? null])];`);
  expect(got).toEqual(["nord", { "win.vsplit": ["space |"] }, [["local", "ws://127.0.0.1:9/ws", null], ["devbox", "wss://box.x.ts.net/ws", null]]]);
  // It changes the theme and drops the host; the first device would see both.
  await device(shared, `await online(); s.settings.actions.update({ theme: "dracula" }); await s.runtimes.removeHost(s.runtimes.hosts()[1].id); await settle(1700);`);
  const last = await device(shared, `await online(); return [s.settings.getState().settings.theme, s.runtimes.hosts().length];`);
  expect(last).toEqual(["dracula", 1]);
}, 20_000);

test("a host with a new address moves on the other devices, also when it is their only one", async () => {
  const shared = join(mkdtempSync(join(tmpdir(), "vaseo-shared-")), "sync.json");
  const edit = await device(shared, `
    s.runtimes.addHost({ id: "box", label: "devbox", url: "wss://z-old.x.ts.net/ws" });
    await online();
    s.runtimes.editHost("box", { label: "devbox", url: "wss://a-new.x.ts.net/ws", password: "s3cret" });
    await settle(1700);
    return s.runtimes.hosts().map((h) => [h.id, h.url]);`);
  expect(edit).toEqual([["local", "ws://127.0.0.1:9/ws"], ["box", "wss://a-new.x.ts.net/ws"]]);
  expect(await Bun.file(shared).text()).not.toContain("s3cret");
  for (const old of ["wss://z-old.x.ts.net/ws", "wss://0-old.x.ts.net/ws"]) {
    const doc = parseDoc(await Bun.file(shared).text());
    await Bun.write(shared, writeDoc({ ...doc, [`host:${old}`]: { at: Date.now() } }));
    const got = await device(shared, `
      s.runtimes.file = { defaultHostId: "local", hosts: [{ id: "local", label: "x", url: ${JSON.stringify(old)} }] };
      await online();
      return s.runtimes.hosts().map((h) => h.url);`, { [`host:${old}`]: { v: { label: "x" }, at: 1 } });
    expect(got).toEqual(["wss://a-new.x.ts.net/ws"]);
  }
}, 20_000);

test("a device that is updated later does not undo a setting that is new to it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vaseo-shared-"));
  const shared = join(dir, "sync.json");
  await device(shared, `await online(); s.settings.actions.update({ archiveDays: 0, archiveCleanup: ["srv"] }); await settle(1700);`);
  // It has synced before, with a version that did not know these settings.
  const got = await device(shared, `await online(); const x = s.settings.getState().settings; return [x.archiveDays, x.archiveCleanup];`, { theme: { v: "nord", at: 5 } });
  expect(got).toEqual([0, ["srv"]]);
  expect(parseDoc(await Bun.file(shared).text()).archiveDays?.v).toBe(0);
}, 20_000);
