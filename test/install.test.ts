import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";
import { archiveName } from "../scripts/package";

const script = join(import.meta.dir, "../install.sh");
const asset = archiveName(`${process.platform}-${process.arch}`);
const dir = mkdtempSync(join(tmpdir(), "vaseo-install-"));
let archive: Buffer;
let tamper = false;
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
  // A stand-in release: a "vaseo" that prints a version, and a one-page web client.
  const stage = join(dir, "stage");
  mkdirSync(join(stage, "bin"), { recursive: true });
  mkdirSync(join(stage, "share/vaseo/web"), { recursive: true });
  writeFileSync(join(stage, "bin/vaseo"), '#!/bin/sh\necho "vaseo 9.9.9"\n');
  chmodSync(join(stage, "bin/vaseo"), 0o755);
  writeFileSync(join(stage, "share/vaseo/web/index.html"), "<p>new</p>");
  for (const f of ["LICENSE", "NOTICE", "THIRD_PARTY_LICENSES.txt"]) writeFileSync(join(stage, "share/vaseo", f), f);
  await $`tar -czf ${join(dir, asset)} -C ${stage} bin share`.quiet();
  archive = readFileSync(join(dir, asset));
  const files: Record<string, () => string | Uint8Array<ArrayBuffer>> = {
    [asset]: () => new Uint8Array(tamper ? Buffer.concat([archive, Buffer.from("x")]) : archive),
    "checksums.txt": () => `${createHash("sha256").update(archive).digest("hex")}  ${asset}\n`,
  };
  const names = Object.keys(files);
  server = Bun.serve({
    port: 0,
    fetch(req) {
      const { pathname, origin } = new URL(req.url);
      const missing = new Response("not found", { status: 404 });
      if (pathname.startsWith("/public/")) {
        const file = pathname.includes("v404") ? undefined : files[pathname.split("/").pop()!];
        return file ? new Response(file()) : missing;
      }
      // The private repository: nothing without the token, and files only by asset id.
      if (req.headers.get("authorization") !== "Bearer secret") return missing;
      if (pathname === "/api/releases/latest") {
        const assets = names.map((name, i) => ({ url: `${origin}/api/releases/assets/${i + 1}`, id: i + 1, name, uploader: { login: "x", url: `${origin}/users/x` } }));
        return Response.json({ url: `${origin}/api/releases/7`, name: "vaseo 9.9.9", assets });
      }
      const id = pathname.match(/^\/api\/releases\/assets\/(\d+)$/)?.[1];
      return id && req.headers.get("accept") === "application/octet-stream" ? new Response(files[names[Number(id) - 1]!]!()) : missing;
    },
  });
});
afterAll(() => void server.stop(true));

// A PATH without gh, so a developer's own login never takes part.
const run = (args: string[], env: Record<string, string> = {}) =>
  $`sh ${script} ${args}`
    .env({ HOME: dir, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", GH_TOKEN: "", VASEO_BASE_URL: `${server.url}public`, VASEO_API_URL: `${server.url}api`, ...env })
    .nothrow()
    .quiet();

test("installs from a private repository, and an upgrade replaces the old client", async () => {
  const prefix = join(dir, "private");
  mkdirSync(join(prefix, "share/vaseo/web"), { recursive: true });
  writeFileSync(join(prefix, "share/vaseo/web/old.js"), "old");
  const r = await run(["--prefix", prefix], { GH_TOKEN: "secret" });
  expect(r.stderr.toString()).toBe("");
  expect(r.stdout.toString()).toContain("Installed vaseo 9.9.9");
  expect(readFileSync(join(prefix, "share/vaseo/web/index.html"), "utf8")).toBe("<p>new</p>");
  expect(existsSync(join(prefix, "share/vaseo/web/old.js"))).toBe(false);
  await run(["--prefix", prefix, "--uninstall"]);
  expect(existsSync(join(prefix, "bin/vaseo"))).toBe(false);
  expect(existsSync(join(prefix, "share/vaseo"))).toBe(false);
});

test("needs no token when the release is public", async () => {
  const prefix = join(dir, "no-token");
  expect((await run(["--prefix", prefix, "--version", "9.9.9"])).exitCode).toBe(0);
  expect(existsSync(join(prefix, "bin/vaseo"))).toBe(true);
});

test("a bad checksum, a missing release or a wrong token installs nothing", async () => {
  const prefix = join(dir, "bad");
  tamper = true;
  const bad = await run(["--prefix", prefix]);
  tamper = false;
  expect(bad.stderr.toString()).toContain("checksum mismatch");
  expect((await run(["--prefix", prefix, "--version", "404.0.0"])).stderr.toString()).toContain("download failed");
  expect((await run(["--prefix", prefix], { GH_TOKEN: "wrong" })).stderr.toString()).toContain("release not found");
  expect(existsSync(prefix)).toBe(false);
});
