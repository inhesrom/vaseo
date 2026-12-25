import { browserShimAliases } from "../opentui/packages/core/src/browser/shims/index.ts"
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
const O = resolve(import.meta.dir, "../opentui/packages"), app = resolve(import.meta.dir, process.argv[2]!), out = resolve(import.meta.dir, process.argv[3] ?? "dist")
const shims = browserShimAliases()
const plugin: Bun.BunPlugin = { name: "proof", setup(b) {
  b.onResolve({ filter: /^node:fs$/ }, (a) => a.importer.includes("/patteo/") ? { path: resolve(import.meta.dir, "src/fs.ts") } : undefined)
  b.onResolve({ filter: /^(node:)?[a-z_/]+$/ }, (a) => { const s = shims.find((e) => e.find.test(a.path)); return s ? { path: s.replacement } : undefined })
  b.onResolve({ filter: /app-entry$/ }, () => ({ path: app }))
  b.onResolve({ filter: /^@opentui\/core\/browser$/ }, () => ({ path: `${O}/core/src/browser.ts` }))
  b.onResolve({ filter: /^@opentui\/(core|react)$/ }, (a) => ({ path: `${O}/${a.path.split("/")[1]}/src/index.ts` }))
  b.onResolve({ filter: /^@opentui\/react\/jsx-(dev-)?runtime$/ }, (a) => ({ path: `${O}/react/${a.path.split("/")[2]}.js` }))
  b.onResolve({ filter: /^react(-reconciler|-devtools-core)?(\/.*)?$/ }, (a) => { try { return { path: Bun.resolveSync(a.path, `${O}/react`) } } catch { return undefined } })
} }
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true })
const common = { target: "browser", format: "esm", minify: true, sourcemap: "external", conditions: ["browser"], plugins: [plugin], external: ["*.wasm", "*.scm", "react-devtools-core", "ws"], define: { "process.env.NODE_ENV": '"production"' }, tsconfig: undefined } as const
for (const r of [await Bun.build({ ...common, entrypoints: ["src/main.ts"], outdir: out, splitting: true }), await Bun.build({ ...common, entrypoints: [`${O}/core/src/browser/parser.worker.ts`], outdir: out, naming: "parser.worker.js" })]) { if (!r.success) { console.error(r.logs.join("\n")); process.exit(1) } }
cpSync(`${O}/native/lib/wasm32-wasi/opentui.wasm`, `${out}/opentui.wasm`); cpSync("node_modules/ghostty-web/ghostty-vt.wasm", `${out}/ghostty-vt.wasm`); cpSync(Bun.resolveSync("web-tree-sitter/tree-sitter.wasm", `${O}/core`), `${out}/tree-sitter.wasm`)
const live = process.argv[2]!.includes("live")
writeFileSync(`${out}/index.html`, `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,interactive-widget=resizes-content"><title>vaseo proof</title>
<style>html,body{margin:0;height:100%;background:#1e1e2e;overflow:hidden;color:#cdd6f4;font:16px system-ui}#root{position:fixed;inset:0 0 auto 0;height:100dvh;display:flex;flex-direction:column}#root[hidden]{display:none}#term{flex:1;min-height:0}#bar{display:none;gap:4px;padding:4px;background:#181825}#bar button{flex:1;height:44px;border:0;border-radius:6px;background:#313244;color:#cdd6f4;font:600 15px system-ui}#bar .on{background:#cba6f7;color:#1e1e2e}@media(pointer:coarse){#bar{display:flex}}form{max-width:420px;margin:15vh auto;padding:0 20px;display:grid;gap:12px}input,form button{font-size:16px;padding:12px;border-radius:8px;border:1px solid #45475a;background:#313244;color:inherit}</style>
${live ? `<form id=login><b>vaseo browser proof</b><label for=url>Daemon address</label><input id=url autocapitalize=off autocorrect=off><label for=pw>Daemon password (kept in memory only)</label><input id=pw type=password autocomplete=off><button>Connect</button></form>` : ""}
<div id=root ${live ? "hidden" : ""}><div id=term></div><div id=bar></div></div><script type=module src=./main.js></script>`)
