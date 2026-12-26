/**
 * `vaseo web`: serves the web client on this machine and forwards /ws to the local daemon.
 * The daemon still sees the browser's own Host and Origin, so its checks (and its password)
 * decide who gets in. It listens on loopback only; `tailscale serve` is what makes it reachable.
 */
import type { ServerWebSocket } from "bun";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

interface Link {
  headers: Record<string, string>;
  protocols: string[];
  upstream?: WebSocket;
  waiting: (string | Uint8Array<ArrayBuffer>)[];
}

export interface WebServerOptions {
  port: number;
  /** The daemon's WebSocket address, e.g. ws://127.0.0.1:6767/ws. */
  daemon: string;
  dir?: string;
}

/** The built client: next to the binary when installed, or in dist/ when run from source. */
export function findWebDir(): string | null {
  const places = [join(process.execPath, "../web"), join(process.execPath, "../../share/vaseo/web"), resolve(import.meta.dir, "../dist/web")];
  return places.find((p) => existsSync(join(p, "index.html"))) ?? null;
}

const SECURITY = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws: wss: data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

/** Close codes a server may not send itself (1005, 1006, 1015) become a plain close. */
const closeCode = (code: number) => (code === 1000 || (code >= 3000 && code <= 4999) ? code : 1011);

export function startWebServer({ port, daemon, dir = findWebDir() ?? undefined }: WebServerOptions) {
  if (!dir) throw new Error("The web client is not built. Run: bun run build:web");
  const zipped = new Map<string, { at: number; bytes: Uint8Array<ArrayBuffer> }>();
  return Bun.serve<Link>({
    port,
    hostname: "127.0.0.1",
    async fetch(req, server) {
      const { pathname } = new URL(req.url);
      if (pathname === "/ws") {
        const protocols = (req.headers.get("sec-websocket-protocol") ?? "").split(",").map((p) => p.trim()).filter(Boolean);
        const headers: Record<string, string> = {};
        for (const name of ["host", "origin", "x-forwarded-proto", "x-forwarded-for"]) {
          const value = req.headers.get(name);
          if (value) headers[name] = value;
        }
        const reply = protocols[0] ? { "sec-websocket-protocol": protocols[0] } : undefined;
        return server.upgrade(req, { data: { headers, protocols, waiting: [] }, headers: reply }) ? undefined : new Response("Expected a WebSocket", { status: 426 });
      }
      if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
      // Only files directly inside the build folder: or in assets/<language>/, and never "..".
      const name = pathname === "/" ? "index.html" : pathname.slice(1);
      if (!/^(assets\/\w+\/)?\w[\w.-]*$/.test(name)) return new Response("Not found", { status: 404 });
      const file = Bun.file(join(dir, name));
      if (!(await file.exists())) return new Response("Not found", { status: 404 });
      const etag = `"${file.lastModified}-${file.size}"`;
      const headers: Record<string, string> = { ...SECURITY, etag, "cache-control": "no-cache", "content-type": file.type, vary: "accept-encoding" };
      if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
      if (!req.headers.get("accept-encoding")?.includes("gzip")) return new Response(file, { headers });
      let z = zipped.get(name);
      if (z?.at !== file.lastModified) zipped.set(name, (z = { at: file.lastModified, bytes: Bun.gzipSync(new Uint8Array(await file.arrayBuffer())) }));
      return new Response(z.bytes, { headers: { ...headers, "content-encoding": "gzip" } });
    },
    websocket: {
      maxPayloadLength: 64 * 1024 * 1024,
      idleTimeout: 0,
      open(ws: ServerWebSocket<Link>) {
        const link = ws.data;
        const upstream = new WebSocket(daemon, { headers: link.headers, protocols: link.protocols } as never);
        upstream.binaryType = "arraybuffer";
        link.upstream = upstream;
        upstream.onopen = () => {
          for (const m of link.waiting.splice(0)) upstream.send(m);
        };
        upstream.onmessage = (e) => void ws.send(typeof e.data === "string" ? e.data : new Uint8Array(e.data as ArrayBuffer));
        upstream.onclose = (e) => ws.close(closeCode(e.code), e.reason);
      },
      message(ws, message) {
        const { upstream, waiting } = ws.data;
        const data = typeof message === "string" ? message : Uint8Array.from(message);
        if (upstream?.readyState === WebSocket.OPEN) upstream.send(data);
        else if (waiting.length < 100) waiting.push(data);
        else ws.close(1011, "daemon not reachable");
      },
      close(ws) {
        ws.data.upstream?.close();
      },
    },
  });
}
