import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startWebServer } from "../src/web-server";

const dir = mkdtempSync(join(tmpdir(), "vaseo-web-"));
writeFileSync(join(dir, "index.html"), "<p>hello</p>");
writeFileSync(join(dir, "..", "outside.txt"), "secret");
mkdirSync(join(dir, "assets/typescript"), { recursive: true });
writeFileSync(join(dir, "assets/typescript/highlights.scm"), "(x)");
let seen: Record<string, string | null> = {};
const daemon = Bun.serve({
  port: 0,
  fetch(req, server) {
    seen = { host: req.headers.get("host"), origin: req.headers.get("origin"), protocol: req.headers.get("sec-websocket-protocol") };
    if (seen.origin?.includes("evil")) return new Response("no", { status: 403 });
    return server.upgrade(req, { headers: { "sec-websocket-protocol": "a" } }) ? undefined : new Response("no", { status: 400 });
  },
  websocket: {
    message(ws, m) {
      if (m === "refuse") ws.close(4401, "password_required");
      else ws.send(m);
    },
  },
});
let web: ReturnType<typeof startWebServer>;
beforeAll(() => void (web = startWebServer({ port: 0, daemon: `ws://127.0.0.1:${daemon.port}/ws`, dir })));
afterAll(() => {
  web.stop(true);
  daemon.stop(true);
});
const connect = (origin: string) =>
  new WebSocket(`ws://127.0.0.1:${web.port}/ws`, { headers: { Host: "mac.example.ts.net:8444", Origin: origin }, protocols: ["a", "b"] } as never);
const next = (ws: WebSocket, type: "message" | "close") => new Promise<any>((r) => ws.addEventListener(type, r, { once: true }));

test("serves the client, and nothing outside its folder", async () => {
  const at = (p: string) => fetch(`http://127.0.0.1:${web.port}${p}`);
  const page = await at("/");
  expect(await page.text()).toBe("<p>hello</p>");
  expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  expect(await (await at("/assets/typescript/highlights.scm")).text()).toBe("(x)");
  for (const p of ["/assets/../../outside.txt", "/assets/..%2f..%2foutside.txt", "/assets/typescript/../../../outside.txt", "/%2e%2e/outside.txt", "/..%2foutside.txt", "/.env", "/nope.js", "/a/b"]) expect((await at(p)).status).toBe(404);
});

test("the daemon sees the browser's Host, Origin and protocols, and messages pass both ways", async () => {
  const ws = connect("https://mac.example.ts.net:8444");
  ws.binaryType = "arraybuffer";
  ws.addEventListener("open", () => ws.send("early"));
  expect((await next(ws, "message")).data).toBe("early");
  expect(seen).toEqual({ host: "mac.example.ts.net:8444", origin: "https://mac.example.ts.net:8444", protocol: "a, b" });
  ws.send(new Uint8Array([1, 2, 255]));
  expect([...new Uint8Array((await next(ws, "message")).data)]).toEqual([1, 2, 255]);
  ws.close();
});

test("the daemon's refusals reach the browser", async () => {
  const ws = connect("https://mac.example.ts.net:8444");
  ws.addEventListener("open", () => ws.send("refuse"));
  const e = await next(ws, "close");
  expect([e.code, e.reason]).toEqual([4401, "password_required"]);
  const other = connect("https://evil.example");
  expect((await next(other, "close")).code).not.toBe(1000);
});
