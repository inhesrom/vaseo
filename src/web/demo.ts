/** `?demo`: the interface with made-up data and no daemon. */
import { HOST, demoState, seed, seedPanel } from "../../scripts/demo-data";
import { emptyTimeline, hydrateTimeline } from "../paseo/timeline";
import type { AppContextValue } from "../stores/context";
import { timelineKey } from "../stores/session";
import { isHtmlPath } from "../ui/explorer/html";
import { TOUCH } from "../util/touch";

/** Also says whether its script ran and its picture was fetched; neither may happen. */
const DEMO_PAGE = `<!doctype html><html><head><title>Coverage</title><style>body{font:16px system-ui;margin:40px}h1{color:rgb(200,30,90)}</style></head><body>
<h1>Coverage report</h1><p>Checkout is at <b>94%</b>.</p><table border="1"><tr><th>File</th><th>Lines</th></tr><tr><td>luhn.ts</td><td>100%</td></tr></table>
<img src="https://example.com/pixel.png" alt=""><script>document.body.dataset.ran = "yes"; parent.document.title = "taken"</script></body></html>`;

export function demo(): AppContextValue {
  const state = demoState({ theme: "catppuccin-mocha", transparent: false });
  seed(state, { workspace: "w-checkout", agent: "a-checkout" });
  seedPanel(state);
  if (!TOUCH) state.ui.setState({ panelOpen: true }); // as in a real first run
  state.store.actions.setTerminals(HOST, [{ id: "t1", workspaceId: "w-checkout", name: "zsh", title: "bun test" }]);
  let seq = 1000;
  const item = (entry: unknown) => ({ seqStart: ++seq, seqEnd: seq, timestamp: new Date().toISOString(), item: entry });
  const say = (agentId: string, entry: unknown) =>
    state.store.actions.updateTimeline(timelineKey(HOST, agentId), (t) => {
      const next = hydrateTimeline(emptyTimeline(), { epoch: "E", endCursor: { epoch: "E", seq }, entries: [item(entry)] } as never);
      return { ...t, entries: [...t.entries, ...next.entries] };
    });
  const base = (state.runtimes as unknown as { get: () => { readFile: (workspaceId: string, path: string) => Promise<unknown> } }).get();
  const runtime = {
    ...base,
    mentionFiles: async () => ["src/checkout/card-field.tsx", "src/checkout/luhn.ts", "src/checkout/brands.ts", "src/index.tsx", "docs/checkout.md", "package.json"],
    imageBytes: async () => {
      const canvas = Object.assign(document.createElement("canvas"), { width: 640, height: 360 });
      const c = canvas.getContext("2d")!;
      for (const [i, colour] of ["#f38ba8", "#f9e2af", "#a6e3a1", "#89b4fa"].entries()) {
        c.fillStyle = colour;
        c.fillRect(i * 160, 0, 160, 360);
      }
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!)));
      return new Uint8Array(await blob.arrayBuffer());
    },
    readFile: async (workspaceId: string, path: string) =>
      isHtmlPath(path) ? { kind: "text", text: DEMO_PAGE, size: DEMO_PAGE.length, truncated: false } : base.readFile(workspaceId, path),
    fileBytes: async () => new TextEncoder().encode(DEMO_PAGE),
    agentCommands: async () => [
      { name: "compact", description: "Summarise the conversation to free up context", argumentHint: "[what to keep]", kind: "command" },
      { name: "review", description: "Review the changes on this branch", argumentHint: "", kind: "skill" },
    ],
    providers: async () => ({ entries: [{ provider: "claude", label: "Claude", modes: [{ id: "default", label: "Auto" }, { id: "plan", label: "Plan" }] }] }),
    listModels: async () => ({ models: [{ id: "opus", label: "Opus 4.5", thinkingOptions: [{ id: "high", label: "High" }] }, { id: "haiku", label: "Haiku" }] }),
    canClone: () => true,
    home: async () => "/home/you",
    listDirs: async () => ["acme-web", "acme-api", "dotfiles"],
    branches: async () => ({ branches: ["main", "develop", "feat/card-validation"].map((name) => ({ name, remote: true })), main: "main" }),
    pullRequests: async () => [{ number: 42, title: "Validate card numbers as you type", head: "feat/card-validation" }],
    worktrees: async () => [],
    searchRepositories: async (query: string) => ({ repos: [{ repo: `acme/${query}`, address: `https://github.com/acme/${query}.git`, description: "Found on GitHub", isPrivate: false }] }),
    cloneRepository: async () => {
      throw new Error("The demo has no disk to clone to");
    },
    createWorkspace: async () => {
      throw new Error("The demo has no projects on disk");
    },
    archiveRisk: async () => "uncommitted changes",
    archiveWorkspace: async () => ({}),
    loadPrTimeline: async () => ({
      items: [
        { id: "1", author: "mira", body: "Does this accept spaces while typing?", at: Date.now() - 7_200_000, where: "src/checkout/card-field.tsx:12" },
        { id: "2", author: "claude", body: "Yes. `digits` strips them before the check runs.", at: Date.now() - 3_600_000 },
        { id: "3", author: "mira", body: "Good. Looks right to me.", at: Date.now() - 1_800_000, verdict: "approved" },
      ],
    }),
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
  // `?demo=image`: with a picture in the conversation.
  if (new URLSearchParams(location.search).get("demo") === "image") say("a-checkout", { type: "assistant_message", text: "Here is the PNG you asked for:\n\n![Four stripes](/tmp/stripes.png)\n\nClick or tap it to see it larger." });
  return state;
}
