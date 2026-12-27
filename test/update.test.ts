import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";
import { archiveName } from "../scripts/package";

const asset = archiveName(`${process.platform}-${process.arch}`);
const root = join(import.meta.dir, "..");
const dir = mkdtempSync(join(tmpdir(), "vaseo-update-"));
let server: ReturnType<typeof Bun.serve>;
let requests: string[] = [];
/** What the stand-in server gets wrong in this test. */
let broken: "" | "lookup" | "checksum" = "";

beforeAll(async () => {
  // A stand-in release 9.9.9, served as a private repository under /api and a public one under /public.
  const stage = join(dir, "stage");
  mkdirSync(join(stage, "bin"), { recursive: true });
  mkdirSync(join(stage, "share/vaseo/web"), { recursive: true });
  writeFileSync(join(stage, "bin/vaseo"), '#!/bin/sh\necho "vaseo 9.9.9"\n');
  chmodSync(join(stage, "bin/vaseo"), 0o755);
  writeFileSync(join(stage, "share/vaseo/web/index.html"), "<p>new</p>");
  await $`tar -czf ${join(dir, asset)} -C ${stage} bin share`.quiet();
  const archive = readFileSync(join(dir, asset));
  const file = (name: string) =>
    new Response(name === asset ? new Uint8Array(archive) : `${broken === "checksum" ? "0".repeat(64) : createHash("sha256").update(archive).digest("hex")}  ${asset}\n`);
  server = Bun.serve({
    port: 0,
    fetch(req) {
      const { pathname, origin } = new URL(req.url);
      requests.push(pathname);
      if (broken === "lookup") return new Response("not found", { status: 404 });
      if (pathname === "/public/latest") return Response.redirect(`${origin}/public/tag/v9.9.9`);
      if (pathname === "/public/tag/v9.9.9") return new Response("a page");
      const name = [asset, "checksums.txt"].find((n) => pathname === `/public/download/v9.9.9/${n}` || pathname === `/api/releases/assets/${n.length}`);
      const allowed = pathname.startsWith("/public/") || req.headers.get("authorization") === "Bearer secret";
      if (allowed && name) return file(name);
      if (allowed && /^\/api\/releases\/(latest|tags\/v9\.9\.9)$/.test(pathname)) {
        const assets = [asset, "checksums.txt"].map((n) => ({ url: `${origin}/api/releases/assets/${n.length}`, name: n }));
        return Response.json({ url: `${origin}/api/releases/7`, tag_name: "v9.9.9", name: "vaseo 9.9.9", assets, body: 'Not the "tag_name": "v1.0.0"' });
      }
      return new Response("not found", { status: 404 });
    },
  });
});
afterAll(() => {
  server.stop(true);
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  requests = [];
  broken = "";
});

// Only these variables, and a PATH without gh, so a developer's own login never takes part.
const env = (extra: Record<string, string> = {}) => ({ HOME: join(dir, "home"), PATH: "/usr/bin:/bin:/usr/sbin:/sbin", VASEO_BASE_URL: `${server.url}public`, VASEO_API_URL: `${server.url}api`, ...extra });

const oldInstall = (name: string) => {
  const prefix = join(dir, name);
  mkdirSync(join(prefix, "bin"), { recursive: true });
  mkdirSync(join(prefix, "share/vaseo/web"), { recursive: true });
  writeFileSync(join(prefix, "bin/vaseo"), "old binary");
  writeFileSync(join(prefix, "share/vaseo/web/old.js"), "old");
  return prefix;
};
const isUntouched = (prefix: string) =>
  readFileSync(join(prefix, "bin/vaseo"), "utf8") === "old binary" && existsSync(join(prefix, "share/vaseo/web/old.js")) && !existsSync(join(prefix, "bin/vaseo.new")) && !existsSync(join(prefix, "share/vaseo/.new"));

/** Runs update() in its own process, as version `current` installed at `execPath`. */
const runUpdate = async (current: string, execPath: string, extra: Record<string, string> = {}) => {
  const code = `import { update } from ${JSON.stringify(join(root, "src/update.ts"))}; process.exit(await update(${JSON.stringify(current)}, ${JSON.stringify(execPath)}));`;
  const r = await $`${process.execPath} -e ${code}`.cwd(dir).env(env(extra)).nothrow().quiet();
  return { exitCode: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};

test("upgrades the running installation, found through a symlink, from a private repository", async () => {
  const prefix = oldInstall("private");
  const link = join(dir, "linked-vaseo");
  symlinkSync(join(prefix, "bin/vaseo"), link);
  // Settings for the installer must not redirect an update.
  const r = await runUpdate("0.4.0", link, { GH_TOKEN: "secret", VASEO_PREFIX: join(dir, "elsewhere"), VASEO_VERSION: "0.1.0" });
  expect(r.err).toBe("");
  expect(r.exitCode).toBe(0);
  expect(r.out).toContain("0.4.0 -> 9.9.9");
  expect(r.out).toContain("Restart vaseo");
  expect(r.out).not.toContain("secret");
  expect(await $`${join(prefix, "bin/vaseo")}`.text()).toBe("vaseo 9.9.9\n");
  expect(readFileSync(join(prefix, "share/vaseo/web/index.html"), "utf8")).toBe("<p>new</p>");
  for (const gone of ["share/vaseo/web/old.js", "share/vaseo/.new", "bin/vaseo.new"]) expect(existsSync(join(prefix, gone))).toBe(false);
  expect(existsSync(join(dir, "elsewhere"))).toBe(false);
});

test("needs no token when the release is public", async () => {
  const prefix = oldInstall("public");
  expect((await runUpdate("0.4.0", join(prefix, "bin/vaseo"))).exitCode).toBe(0);
  expect(await $`${join(prefix, "bin/vaseo")}`.text()).toBe("vaseo 9.9.9\n");
});

test("the latest version, or a newer build, is left alone and nothing is downloaded", async () => {
  const prefix = oldInstall("current");
  for (const [version, says] of [["9.9.9", "already the latest"], ["9.10.0", "newer than the latest release"], ["10.0.0-dev.1", "newer than the latest release"]] as const) {
    requests = [];
    const r = await runUpdate(version, join(prefix, "bin/vaseo"), { GH_TOKEN: "secret" });
    expect(r.exitCode).toBe(0);
    expect(r.out).toContain(says);
    expect(requests).toEqual(["/api/releases/latest"]);
  }
  expect(isUntouched(prefix)).toBe(true);
});

test("running from source refuses, and asks no server", async () => {
  const r = await $`${process.execPath} ${join(root, "src/index.tsx")} update`.cwd(dir).env(env()).nothrow().quiet();
  expect(r.exitCode).toBe(1);
  expect(r.stderr.toString()).toContain("not an installed one");
  expect(requests).toEqual([]);
});

test("a failed lookup, download or write keeps the old installation", async () => {
  const prefix = oldInstall("failing");
  const bin = join(prefix, "bin/vaseo");
  const fails = async (says: string, extra?: Record<string, string>) => {
    const r = await runUpdate("0.4.0", bin, extra);
    expect(r.exitCode).toBe(1);
    expect(r.err).toContain(says);
    expect(r.err).toContain("You still have vaseo 0.4.0");
    expect(r.out + r.err).not.toContain("wrong-token");
    expect(isUntouched(prefix)).toBe(true);
  };
  await fails("could not look up the latest release", { GH_TOKEN: "wrong-token" });
  broken = "lookup";
  await fails("set GH_TOKEN");
  broken = "checksum";
  await fails("checksum mismatch");
  broken = "";
  if (process.getuid?.() === 0) return; // root may write anywhere
  chmodSync(join(prefix, "bin"), 0o555);
  await fails("nothing was installed").finally(() => chmodSync(join(prefix, "bin"), 0o755));
});
