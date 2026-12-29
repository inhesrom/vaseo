/**
 * Writes THIRD_PARTY_LICENSES.txt: the notices for everything a release contains that is not vaseo's own.
 *
 *   bun scripts/licenses.ts
 *
 * Packages come from the lockfile's install, so run it again after changing a dependency; a test fails
 * until you do. `licenses/` holds the texts that no installed package carries: what Bun links into the
 * binaries it compiles, the syntax grammars OpenTUI ships, and packages that forgot their license file.
 * When the Bun version in .github/workflows/release.yml changes, check licenses/bun against its LICENSE.md.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const LICENSE_FILE = /^(licen[sc]e|copying|notice|patents|authors|ffmpeg-source)/i;
const NATIVE = /^@opentui\/core-(darwin|linux|win32)-/;
// Types and the compiler are used while building and are not in what is built.
const BUILD_ONLY = /^(@types\/|typescript$|@typescript\/)/;

interface Manifest {
  name: string;
  version: string;
  license?: string;
  repository?: string | { url?: string };
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n").trim();
const manifest = (dir: string) => JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Manifest;
const texts = (dir: string) => readdirSync(dir).filter((f) => LICENSE_FILE.test(f)).sort();

/** Where Node would find `name` for code in `from`. */
function locate(name: string, from: string): string | undefined {
  for (let dir = from; ; dir = dirname(dir)) {
    const hit = join(dir, "node_modules", name);
    if (existsSync(join(hit, "package.json"))) return hit;
    if (dir === root || dir === dirname(dir)) return undefined;
  }
}

/** Every package that can end up in a release, by folder. */
function bundled(): Map<string, Manifest> {
  const found = new Map<string, Manifest>();
  const visit = (name: string, from: string, required: boolean) => {
    if (BUILD_ONLY.test(name)) return;
    const dir = locate(name, from);
    if (!dir) {
      if (required) throw new Error(`${name} is not installed; run bun install`);
      return;
    }
    if (found.has(dir)) return;
    const m = manifest(dir);
    found.set(dir, m);
    for (const d of Object.keys(m.dependencies ?? {})) visit(d, dir, !(d in (m.optionalDependencies ?? {})));
    for (const d of Object.keys({ ...m.peerDependencies, ...m.optionalDependencies })) visit(d, dir, false);
  };
  for (const name of Object.keys(manifest(root).dependencies ?? {})) visit(name, root, true);
  return found;
}

const section = (title: string, body: string) => `${"=".repeat(80)}\n${title}\n${"=".repeat(80)}\n\n${body}\n`;
const stored = (folder: string) =>
  readdirSync(join(root, "licenses", folder)).sort().map((f) => ({ name: basename(f, ".txt"), text: read(join(root, "licenses", folder, f)) }));

export function thirdPartyLicenses(): string {
  const packages: { title: string; body: string }[] = [];
  let native: { title: string; body: string } | undefined;
  for (const [dir, m] of bundled()) {
    const files = texts(dir);
    const spare = join(root, "licenses/packages", `${m.name.replace("/", "__")}.txt`);
    if (!files.length && !existsSync(spare)) throw new Error(`${m.name} has no license file; add its text as ${spare}`);
    const body = files.length ? files.map((f) => (files.length > 1 ? `--- ${f} ---\n\n` : "") + read(join(dir, f))).join("\n\n") : read(spare);
    // Each platform's package carries the same texts, and only some platforms are installed.
    if (NATIVE.test(m.name)) native ??= { title: `OpenTUI native library ${m.version} (${m.license})`, body };
    else packages.push({ title: `${m.name} ${m.version} (${m.license})`, body });
  }
  if (!native) throw new Error("no OpenTUI native package is installed; run bun install");
  packages.sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));

  return [
    read(join(root, "licenses/intro.txt")) + "\n",
    ...packages.map((p) => section(p.title, p.body)),
    section(native.title, native.body),
    ...stored("opentui-assets").map((t) => section(`${t.name} (syntax grammars and queries shipped with OpenTUI)`, t.text)),
    ...stored("bun").map((t) => section(t.name === "00-bun" ? "Bun" : `${t.name.replace(/^npm-/, "")} (part of Bun)`, t.text)),
  ].join("\n");
}

if (import.meta.main) {
  writeFileSync(join(root, "THIRD_PARTY_LICENSES.txt"), thirdPartyLicenses());
  console.log("Wrote THIRD_PARTY_LICENSES.txt");
}
