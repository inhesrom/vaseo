// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
/**
 * Builds the release archives: one per platform, each with the standalone binary and the web client,
 * plus checksums.txt. Bun cross-compiles, so any machine can build them all.
 *
 *   bun scripts/package.ts                      all targets into dist/release
 *   bun scripts/package.ts --targets linux-x64  just one
 *
 * An archive unpacks over a prefix such as ~/.local; the binary finds ../share/vaseo/web itself.
 * Names carry no version, so `releases/latest/download/<name>` keeps working.
 * Needs every platform's native OpenTUI package: `bun install --os="*" --cpu="*"`.
 */
import { $ } from "bun";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

export const TARGETS = ["darwin-arm64", "darwin-x64", "linux-x64", "linux-arm64"] as const;
export const archiveName = (target: string) => `vaseo-${target}.tar.gz`;

if (import.meta.main) {
  const { values } = parseArgs({ options: { targets: { type: "string" } } });
  const targets = values.targets ? values.targets.split(",").map((t) => t.trim()) : [...TARGETS];
  for (const t of targets) if (!(TARGETS as readonly string[]).includes(t)) throw new Error(`unknown target "${t}" (known: ${TARGETS.join(", ")})`);

  process.chdir(resolve(import.meta.dir, ".."));
  const out = "dist/release";
  const stage = "dist/release-stage";
  rmSync(out, { recursive: true, force: true });
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  await $`bun scripts/build-web.ts`;

  const sums: string[] = [];
  for (const target of targets) {
    console.log(`${target}: compiling`);
    const dir = join(stage, target);
    const share = join(dir, "share/vaseo");
    mkdirSync(join(dir, "bin"), { recursive: true });
    mkdirSync(share, { recursive: true });
    // Linux links glibc: tell OpenTUI at build time so only that native library is embedded.
    const defines = target.startsWith("linux") ? ["--define", 'process.env.OPENTUI_LIBC="glibc"'] : [];
    await $`bun build --compile --minify --target=bun-${target} ${defines} ./src/index.tsx --outfile ${join(dir, "bin/vaseo")}`.quiet();
    cpSync("dist/web", join(share, "web"), { recursive: true });
    for (const f of ["LICENSE", "NOTICE", "THIRD_PARTY_LICENSES.txt"]) cpSync(f, join(share, f));

    const name = archiveName(target);
    await $`tar -czf ${join(out, name)} -C ${dir} bin share`.env({ ...process.env, COPYFILE_DISABLE: "1" }).quiet();
    const bytes = readFileSync(join(out, name));
    sums.push(`${createHash("sha256").update(bytes).digest("hex")}  ${name}\n`);
    console.log(`  ${name}  ${(bytes.length / 1024 / 1024).toFixed(1)} MB`);
  }
  writeFileSync(join(out, "checksums.txt"), sums.join(""));
  rmSync(stage, { recursive: true, force: true });
}
