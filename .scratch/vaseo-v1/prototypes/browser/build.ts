import { browserShimAliases } from "../opentui/packages/core/src/browser/shims/index.ts"
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
const O = resolve(import.meta.dir, "../opentui/packages"), app = resolve(import.meta.dir, process.argv[2]!), out = resolve(import.meta.dir, process.argv[3] ?? "dist")
const shims = browserShimAliases()
const plugin: Bun.BunPlugin = { name: "proof", setup(b) {
  b.onResolve({ filter: /^node:fs$/ }, (a) => a.importer.includes("/patteo/") ? { path: resolve(import.meta.dir, "src/fs.ts") } : undefined)
  b.onResolve({ filter: /^(node:)?[a-z_/]+$/ }, (a) => { const s = shims.find((e) => e.find.test(a.path)); return s ? { path: s.replacement } : undefined })
  b.onResolve({ filter: /^@getpaseo\// }, (a) => ({ path: Bun.resolveSync(a.path, resolve(import.meta.dir, "../patteo")) }))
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
writeFileSync(`${out}/index.html`, `<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content"><meta name=apple-mobile-web-app-capable content=yes><meta name=apple-mobile-web-app-status-bar-style content=black-translucent><meta name=theme-color content="#181825"><title>vaseo proof</title>
<style>
html,body{margin:0;height:100%;background:#181825;overflow:hidden;overscroll-behavior:none;color:#cdd6f4;font:16px system-ui;-webkit-text-size-adjust:100%}[hidden]{display:none!important}
#root{position:fixed;inset:0 0 auto 0;height:100dvh;display:flex;flex-direction:column;box-sizing:border-box;padding:env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left)}
#term{flex:1;min-height:0;background:#1e1e2e}#chrome{display:none}
.touch #root{overflow:hidden}.touch #term{margin-right:-15px;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
.touch #chrome{display:flex;flex-direction:column;background:#181825;padding-bottom:env(safe-area-inset-bottom)}
button{font:600 15px system-ui;color:#cdd6f4;border:0;background:none;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
#compose{display:flex;align-items:flex-end;gap:8px;padding:6px 10px;margin:0}
#msg{flex:1;min-width:0;box-sizing:border-box;height:44px;max-height:140px;resize:none;border:0;border-left:3px solid #cba6f7;border-radius:0;background:#313244;color:#cdd6f4;font:16px/22px ui-monospace,Menlo,monospace;padding:11px 12px;outline:0}#msg:focus{border-left-color:#a6e3a1}#msg::placeholder{color:#a6adc8}
#send{width:44px;height:44px;flex:none;background:#cba6f7;color:#1e1e2e;font-size:20px;border-radius:8px}#send:disabled{background:#313244;color:#7f849c}#send.stop{background:#f38ba8}
#bar{display:flex;gap:4px;padding:6px}#bar button{flex:1;min-width:0;height:44px;background:#313244;border-radius:6px;padding:0}#bar .on{background:#cba6f7;color:#1e1e2e}
#nav{display:flex}#nav button{position:relative;flex:1;min-width:0;height:50px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;color:#a6adc8;padding:0}#nav i{font:16px/20px ui-monospace,Menlo,monospace}#nav span{font-size:11px;font-weight:500}#nav .on{color:#cba6f7}#nav em{position:absolute;top:4px;left:calc(50% + 8px);min-width:16px;height:16px;border-radius:8px;background:#f9e2af;color:#1e1e2e;font:700 11px/16px system-ui;text-align:center}
@media(min-width:600px){.touch #chrome{flex-direction:row;align-items:center}#nav{flex:0 0 330px}#compose,#bar{flex:1;order:2}}
#login{position:relative;z-index:1;max-width:420px;margin:12vh auto;padding:0 20px;display:grid;gap:12px}#login input,#login button{font-size:16px;padding:12px;border-radius:8px;border:1px solid #45475a;background:#313244;color:inherit}
</style>
${live ? `<form id=login><b>vaseo browser proof</b><label for=url>Daemon address</label><input id=url autocapitalize=off autocorrect=off><label for=pw>Daemon password (kept in memory only)</label><input id=pw type=password autocomplete=off><button>Connect</button></form>` : ""}
<div id=root ${live ? "hidden" : ""}><div id=term></div><div id=chrome><div id=bar hidden></div><form id=compose hidden><textarea id=msg rows=1 aria-label="Message the agent" enterkeyhint=enter></textarea><button id=send aria-label=Send>↑</button></form><nav id=nav aria-label=Panes></nav></div></div><script type=module src=./main.js></script></html>`)
