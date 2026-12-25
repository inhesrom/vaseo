/** Builds the web client into dist/web: bun run build:web */
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const vendor = join(root, "vendor/opentui-web/dist");
const out = join(root, "dist/web");
const plugin: Bun.BunPlugin = {
  name: "vaseo-web",
  setup(b) {
    // The browser build of OpenTUI core, already patched and bundled.
    b.onResolve({ filter: /^@opentui\/core\/browser$/ }, () => ({ path: join(vendor, "browser.js") }));
    b.onResolve({ filter: /^@opentui\/core$/ }, () => ({ path: join(vendor, "index.js") }));
  },
};
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const result = await Bun.build({
  entrypoints: [join(root, "src/web/main.ts")],
  outdir: out,
  target: "browser",
  format: "esm",
  splitting: true,
  minify: true,
  conditions: ["browser"],
  external: ["react-devtools-core", "ws"],
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [plugin],
});
if (!result.success) {
  console.error(result.logs.join("\n"));
  process.exit(1);
}
for (const f of ["opentui.wasm", "tree-sitter.wasm", "parser.worker.js"]) cpSync(join(vendor, f), join(out, f));
// Grammars for code colours; each is fetched when a message first needs it.
cpSync(join(root, "node_modules/@opentui/core/assets"), join(out, "assets"), { recursive: true });
cpSync(join(root, "node_modules/ghostty-web/ghostty-vt.wasm"), join(out, "ghostty-vt.wasm"));
cpSync(join(root, "src/web/index.html"), join(out, "index.html"));
console.log(`Built ${out}`);
