import { afterEach, expect, test } from "bun:test";
import type { ServerWebSocket } from "bun";
import { RuntimeManager } from "../src/paseo/runtime-manager";
import { createSessionStore } from "../src/stores/session";

const PAGE = { nextCursor: null, prevCursor: null, hasMore: false };
const said = (seq: number) => ({ provider: "claude", item: { type: "assistant_message", text: `message ${seq}`, messageId: `m${seq}` }, timestamp: new Date().toISOString(), seqStart: seq, seqEnd: seq, sourceSeqRanges: [{ startSeq: seq, endSeq: seq }], collapsed: [] });

let stop: (() => unknown) | null = null;
afterEach(async () => {
  await stop?.();
  stop = null;
});

/** A daemon with one conversation, whose connections can go silent the way they do after a sleep. */
function daemon(port = 0) {
  const history = [said(1), said(2)];
  const asked: string[] = [];
  const silent = new Set<unknown>();
  let latest: { ws: ServerWebSocket<unknown>; subscriptionId: string } | null = null;
  let ids = 0;
  let connections = 0;
  let last: ServerWebSocket<unknown> | null = null;
  const answer = (m: any, ws: ServerWebSocket<unknown>) => {
    const reply = (type: string, more: object) => ({ type, payload: { requestId: m.requestId, ...more } });
    const subscriptionId = `s${++ids}`;
    switch (m.type) {
      case "fetch_agents_request": return reply("fetch_agents_response", { subscriptionId, entries: [], pageInfo: PAGE });
      case "fetch_workspaces_request": return reply("fetch_workspaces_response", { subscriptionId, entries: [], emptyProjects: [], pageInfo: PAGE });
      case "project.list.request": return reply("project.list.response", { projects: [] });
      case "session.events.set_subscription.request": return reply("session.events.set_subscription.response", { subscriptionId });
      case "agent.timeline.set_subscription.request":
        latest = { ws, subscriptionId };
        return reply("agent.timeline.set_subscription.response", { subscriptionId, agentIds: m.agentIds });
      case "fetch_agent_timeline_request": {
        const seq = history.length;
        return reply("fetch_agent_timeline_response", {
          agentId: m.agentId, agent: null, direction: "tail", projection: "projected", epoch: "E", reset: false, staleCursor: false, gap: false,
          window: { minSeq: 1, maxSeq: seq, nextSeq: seq + 1 }, startCursor: { epoch: "E", seq: 1 }, endCursor: { epoch: "E", seq }, hasOlder: false, hasNewer: false, entries: history, error: null,
        });
      }
    }
    return null;
  };
  const send = (ws: ServerWebSocket<unknown>, message: object) => ws.send(JSON.stringify({ type: "session", message }));
  const server = Bun.serve({
    port,
    fetch: (req, s) => (s.upgrade(req) ? undefined : new Response("no")),
    websocket: {
      open(ws) {
        connections++;
        last = ws;
      },
      async message(ws, raw) {
        if (silent.has(ws)) return;
        const m = JSON.parse(String(raw));
        if (m.type === "hello") return void send(ws, { type: "status", payload: { status: "server_info", serverId: "S", version: "0.19.2", features: { ownedSubscriptions: true } } });
        if (m.type === "ping") return void ws.send(JSON.stringify({ type: "pong" }));
        if (!m.message) return;
        asked.push(m.message.type);
        const out = answer(m.message, ws);
        // Slow enough that what waits for the projects comes well after the history.
        if (m.message.type === "project.list.request") await Bun.sleep(400);
        if (out) send(ws, out);
      },
    },
  });
  return {
    port: server.port!,
    stop: () => server.stop(true),
    connections: () => connections,
    asked: (type: string) => asked.includes(type),
    hangUp: () => last!.close(),
    reads: () => asked.filter((t) => t === "fetch_agent_timeline_request").length,
    /** Another message in the conversation; followers hear of it unless their connection is dead. */
    say() {
      const entry = said(history.length + 1);
      history.push(entry);
      if (latest && !silent.has(latest.ws)) send(latest.ws, { type: "agent_stream", payload: { subscriptionId: latest.subscriptionId, agentId: "a", event: { type: "timeline", item: entry.item, provider: "claude" }, timestamp: entry.timestamp, seq: entry.seqEnd, epoch: "E" } });
    },
    goSilent: () => void silent.add(latest!.ws),
  };
}

function client(port: number) {
  const store = createSessionStore();
  const runtimes = new RuntimeManager(store, { hostsFile: { defaultHostId: "h", hosts: [{ id: "h", label: "h", url: `ws://127.0.0.1:${port}/ws` }] } });
  runtimes.start("h");
  const timeline = () => store.getState().timelines["h:a"];
  return {
    store, runtimes, timeline,
    messages: () => timeline()?.entries.length ?? 0,
    /** As if no timer had run for a minute. */
    wake: () => void ((runtimes.get("h") as unknown as { polledAt: number }).polledAt -= 60_000),
  };
}

async function until(ok: () => boolean, ms: number) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("took too long");
    await Bun.sleep(10);
  }
}

async function opened() {
  const d = daemon();
  const c = client(d.port);
  stop = () => (d.stop(), c.runtimes.disposeAll());
  c.runtimes.get("h")!.openTimeline("a");
  await until(() => c.messages() === 2, 3000);
  await Bun.sleep(700);
  return { d, c };
}

test("a connection that died in its sleep is replaced on waking, and the history is read once", async () => {
  const { d, c } = await opened();
  expect(d.reads()).toBe(1);
  d.goSilent();
  d.say();
  c.wake();
  await until(() => c.messages() === 3, 4000);
  await Bun.sleep(900);
  expect(d.reads()).toBe(2);
  expect(d.connections()).toBe(2);
  expect(c.timeline()!.lastError).toBeNull();
  d.say();
  await until(() => c.messages() === 4, 1000);
}, 15_000);

test("a connection that survived is kept", async () => {
  const { d, c } = await opened();
  c.wake();
  await Bun.sleep(2200);
  expect(d.connections()).toBe(1);
  expect(d.reads()).toBe(1);
}, 15_000);

test("reconnecting by hand keeps the open conversation live, also from a dead connection or with a new password", async () => {
  const { d, c } = await opened();
  const steps = [() => c.runtimes.reconnectHost("h"), () => (d.goSilent(), c.runtimes.reconnectHost("h")), () => (d.goSilent(), c.runtimes.setPassword("h", "new"))];
  for (const [i, step] of steps.entries()) {
    step();
    d.say(); // while away
    await until(() => c.messages() === 3 + i * 2, 3000);
    await until(() => d.connections() === 2 + i, 1000);
    await Bun.sleep(700);
    expect(d.reads()).toBe(2 + i);
    d.say();
    await until(() => c.messages() === 4 + i * 2, 1000);
    expect(c.store.getState().hosts.h!.connection.status).toBe("connected");
  }
}, 20_000);

test("a conversation opened while the host is away loads once it is there", async () => {
  const first = daemon();
  first.stop();
  const c = client(first.port);
  stop = () => c.runtimes.disposeAll();
  await until(() => c.store.getState().hosts.h!.connection.status === "disconnected", 3000);
  c.runtimes.get("h")!.openTimeline("a");
  await Bun.sleep(50);
  const d = daemon(first.port);
  stop = () => (d.stop(), c.runtimes.disposeAll());
  await until(() => c.messages() === 2, 8000);
  expect(c.timeline()!.lastError).toBeNull();
}, 15_000);

test("a host that hung up while everything was being set up is set up on the next connection", async () => {
  const d = daemon();
  const c = client(d.port);
  stop = () => (d.stop(), c.runtimes.disposeAll());
  await until(() => d.asked("project.list.request"), 3000);
  d.hangUp();
  expect(d.asked("session.events.set_subscription.request")).toBe(false);
  await until(() => d.asked("session.events.set_subscription.request"), 4000);
}, 15_000);
