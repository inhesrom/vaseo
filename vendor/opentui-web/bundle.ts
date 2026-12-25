/** Bundles patched OpenTUI core for browsers: bun vendor/opentui-web/bundle.ts <opentui checkout> */
import { cpSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
const core = join(resolve(process.argv[2]!), "packages/core");
const out = join(import.meta.dir, "dist");
const { browserShimAliases } = await import(join(core, "src/browser/shims/index.ts"));
const shims = browserShimAliases() as { find: RegExp; replacement: string }[];
const plugin: Bun.BunPlugin = {
  name: "opentui-browser-shims",
  setup: (b) => void b.onResolve({ filter: /^(node:)?[a-z_/]+$/ }, (a) => {
    const hit = shims.find((s) => s.find.test(a.path));
    return hit ? { path: hit.replacement } : undefined;
  }),
};
rmSync(out, { recursive: true, force: true });
const common = { outdir: out, target: "browser", format: "esm", minify: true, conditions: ["browser"], plugins: [plugin], external: ["*.wasm", "*.scm"] } as const;
for (const r of [
  await Bun.build({ ...common, entrypoints: [join(core, "src/browser.ts"), join(core, "src/index.ts")], splitting: true, naming: { entry: "[name].js", chunk: "chunk-[hash].js" } }),
  await Bun.build({ ...common, entrypoints: [join(core, "src/browser/parser.worker.ts")], naming: "parser.worker.js" }),
]) if (!r.success) throw new Error(r.logs.join("\n"));
cpSync(join(core, "../native/lib/wasm32-wasi/opentui.wasm"), join(out, "opentui.wasm"));
cpSync(Bun.resolveSync("web-tree-sitter/tree-sitter.wasm", core), join(out, "tree-sitter.wasm"));
cpSync(join(core, "../../LICENSE"), join(out, "LICENSE"), { force: true });
console.log(readdirSync(out).join("\n"));
