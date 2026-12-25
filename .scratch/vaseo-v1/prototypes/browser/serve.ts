import { gzipSync } from "node:zlib"
const cache = new Map<string, Uint8Array>()
export const serve = (port = 0) => Bun.serve({ port, hostname: "127.0.0.1", async fetch(r) { const p = new URL(r.url).pathname; const f = Bun.file(import.meta.dir + "/dist" + (p.endsWith("/") ? p + "index.html" : p)); if (!(await f.exists())) return new Response("no", { status: 404 }); let z = cache.get(p); if (!z) cache.set(p, (z = gzipSync(new Uint8Array(await f.arrayBuffer())))); return new Response(z, { headers: { "content-type": f.type, "content-encoding": "gzip", "x-size": String(z.length) } }) } })
if (import.meta.main) console.log(serve(Number(process.argv[2] ?? 8099)).url.href)
