/** `?demo`: the interface with made-up data and no daemon. */
import { HOST, demoState, seed, seedPanel } from "../../scripts/demo-data";
import { emptyTimeline, hydrateTimeline } from "../paseo/timeline";
import type { AppContextValue } from "../stores/context";
import { timelineKey } from "../stores/session";

export function demo(): AppContextValue {
  const state = demoState({ theme: "catppuccin-mocha", transparent: false });
  seed(state, { workspace: "w-checkout", agent: "a-checkout" });
  seedPanel(state);
  state.store.actions.setTerminals(HOST, [{ id: "t1", workspaceId: "w-checkout", name: "zsh", title: "bun test" }]);
  let seq = 1000;
  const item = (entry: unknown) => ({ seqStart: ++seq, seqEnd: seq, timestamp: new Date().toISOString(), item: entry });
  const say = (agentId: string, entry: unknown) =>
    state.store.actions.updateTimeline(timelineKey(HOST, agentId), (t) => {
      const next = hydrateTimeline(emptyTimeline(), { epoch: "E", endCursor: { epoch: "E", seq }, entries: [item(entry)] } as never);
      return { ...t, entries: [...t.entries, ...next.entries] };
    });
  const base = (state.runtimes as unknown as { get: () => object }).get();
  const runtime = {
    ...base,
    send: async (agentId: string, text: string) => {
      say(agentId, { type: "user_message", text });
      setTimeout(() => say(agentId, { type: "assistant_message", text: `Demo reply. You sent ${text.length} characters:\n\n> ${text}` }), 600);
    },
    createTerminal: async (workspaceId: string) => {
      const id = `t${++seq}`;
      state.store.actions.addTerminal(HOST, { id, workspaceId, name: "zsh" });
      return id;
    },
    killTerminal: async (id: string) => state.store.actions.removeTerminal(HOST, id),
    attachTerminal: async (_id: string, _size: unknown, on: (event: unknown) => void) => {
      const feed = (text: string) => on({ type: "output", data: new TextEncoder().encode(text) });
      setTimeout(() => feed("\x1b[1;34mdemo\x1b[0m \x1b[32m❯\x1b[0m "), 30);
      return { resize() {}, write: (text: string) => feed(text === "\r" ? "\r\n\x1b[1;34mdemo\x1b[0m \x1b[32m❯\x1b[0m " : text) };
    },
  };
  Object.assign(state.runtimes, { get: () => runtime });
  return state;
}
