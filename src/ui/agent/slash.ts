// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
/**
 * Slash commands typed into the composer ("/fork"). Kept pure apart from the action
 * bodies, so the matching rules (partial names, ambiguity, arguments) are unit-tested.
 */
import type { RuntimeManager } from "../../paseo/runtime-manager";
import { tabsKey, type UiStore } from "../../stores/ui";
import type { SessionStore } from "../../stores/session";
import { confirmDeleteAgent, selection } from "../../keyboard/commands";
import { sendSideChat, sideChatKey } from "../btw/side-chat";
import { getParentAgentIdFromLabels } from "@getpaseo/protocol/agent-labels";
import { canStop } from "../status";
import { clearAgent } from "../workspace/close-tab";
import * as T from "../workspace/tabs-model";
import { longestCommonPrefix } from "../../util/text";

export interface SlashCtx {
  ui: UiStore;
  store: SessionStore;
  runtimes: RuntimeManager;
}

export interface SlashCommand {
  /** Without the leading slash. */
  name: string;
  title: string;
  hint?: string;
  when?: (ctx: SlashCtx) => boolean;
  /** Only for agents that have no command of this name themselves. */
  fallback?: true;
  /** `args` is the text after the command name, trimmed; undefined when there is none. */
  run: (ctx: SlashCtx, args?: string) => void | Promise<void>;
}

const active = (ctx: SlashCtx) => selection({ ui: ctx.ui, store: ctx.store });

export const SLASH_COMMANDS: SlashCommand[] = [
  {
    name: "fork",
    title: "Fork this conversation into a new tab",
    hint: "carries the whole history up to now",
    when: (c) => !!active(c).agent,
    run: async (c) => {
      const { hostId, workspaceId, agentId } = active(c);
      if (!hostId || !workspaceId || !agentId) return;
      if (!c.ui.getState().tabs[tabsKey(hostId, workspaceId)]) return;
      const id = await c.runtimes.get(hostId)!.fork(agentId);
      c.ui.actions.updateTabs(tabsKey(hostId, workspaceId), (s) => T.openTab(s, id, { after: "active" }));
      c.ui.actions.toast("Forked into a new tab", "success");
    },
  },
  {
    name: "stop",
    title: "Stop the running turn",
    when: (c) => canStop(active(c).agent),
    run: async (c) => {
      const { hostId, agentId } = active(c);
      if (!hostId || !agentId) return;
      await c.runtimes.get(hostId)!.cancel(agentId);
      c.ui.actions.toast("Stopped");
    },
  },
  {
    // Claude clears its own context. Codex, pi and OpenCode leave this to the client.
    name: "clear",
    title: "Start over with a new agent",
    hint: "same model and mode; this one is archived",
    fallback: true,
    when: (c) => {
      const { agent } = active(c);
      return !!agent && !getParentAgentIdFromLabels(agent.labels);
    },
    run: (c) => {
      const { hostId, agentId } = active(c);
      if (hostId && agentId) return clearAgent(c, hostId, agentId);
    },
  },
  {
    name: "delete",
    title: "Delete this agent for good",
    hint: "the X key's confirm, from the composer",
    when: (c) => !!active(c).agent,
    run: (c) => confirmDeleteAgent(c),
  },
  { name: "new", title: "Start a new agent", run: (c) => c.ui.actions.openModal({ kind: "newAgent" }) },
  { name: "import", title: "Import a session started outside Paseo", hint: "from Claude Code, Codex and others on this host", run: (c) => c.ui.actions.openModal({ kind: "importSession" }) },
  { name: "agents", title: "List this workspace's agents", hint: "pick one to open as a tab", when: (c) => !!active(c).workspaceId, run: (c) => c.ui.actions.openModal({ kind: "agents" }) },
  { name: "subagents", title: "Open this agent's subagents", when: (c) => !!active(c).agent, run: (c) => c.ui.actions.openModal({ kind: "subagents" }) },
  {
    name: "btw",
    title: "Side chat: ask beside this conversation",
    hint: "/btw [question] · opens the side chat on the left; follow-ups welcome",
    when: (c) => !!active(c).agent,
    run: async (c, args) => {
      const { hostId, agentId } = active(c);
      const question = (args ?? "").trim();
      if (!hostId || !agentId) return;
      c.ui.actions.openBtw();
      if (!question) return;
      c.ui.actions.setBtwDraft(sideChatKey(hostId, agentId), "");
      await sendSideChat(c, { hostId, agentId, text: question });
    },
  },
  { name: "model", title: "Change this agent's model", run: (c) => c.ui.actions.openModal({ kind: "model" }) },
  { name: "mode", title: "Change this agent's mode", run: (c) => c.ui.actions.openModal({ kind: "mode" }) },
  { name: "thinking", title: "Change this agent's thinking level", run: (c) => c.ui.actions.openModal({ kind: "thinking" }) },
  { name: "settings", title: "Open settings", run: (c) => c.ui.actions.openModal({ kind: "settings" }) },
];

/** The commands that apply right now. */
export function visibleSlash(ctx: SlashCtx): SlashCommand[] {
  return SLASH_COMMANDS.filter((c) => c.when?.(ctx) ?? true);
}

/**
 * The filter text of a slash entry, or null when the draft isn't one.
 * `/fo` → "fo". A space means arguments, so there is nothing left to suggest.
 */
export function slashQuery(text: string): string | null {
  const t = text.trimStart();
  if (!t.startsWith("/") || /\s/.test(t)) return null;
  return t.slice(1);
}

/** One of the agent's own commands or skills. The agent runs it: it is sent as a message. */
export interface AgentSlash {
  name: string;
  title: string;
  hint?: string;
  agent: true;
}
export type SlashItem = SlashCommand | AgentSlash;

/** vaseo's commands and the agent's. Where both have a name, vaseo's wins: /model opens its picker. A fallback gives way. */
export function withAgentCommands(own: SlashCommand[], agent: readonly { name: string; description: string; argumentHint: string }[]): SlashItem[] {
  const theirs = new Set(agent.map((c) => c.name.toLowerCase()));
  const ours = own.filter((c) => !c.fallback || !theirs.has(c.name));
  const taken = new Set(ours.map((c) => c.name));
  const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
  return [
    ...ours,
    ...agent.filter((c) => c.name && !taken.has(c.name.toLowerCase())).map((c): AgentSlash => ({
      name: c.name,
      title: oneLine(c.description),
      hint: [c.argumentHint, c.description].map(oneLine).filter(Boolean).join(" · "),
      agent: true,
    })),
  ];
}

/** What can be named in the middle of a prompt: skills. A command only works as the whole message. */
export function inlineSkills(agent: readonly { name: string; description: string; argumentHint: string; kind?: string }[]): SlashItem[] {
  // Older daemons do not say which is which.
  return withAgentCommands([], agent.some((c) => c.kind) ? agent.filter((c) => c.kind === "skill") : agent);
}

const starts = (c: { name: string }, q: string) => c.name.toLowerCase().startsWith(q);
/** "review" also finds "my-plugin:review". */
const startsPart = (c: { name: string }, q: string) => !!q && c.name.toLowerCase().split(":").slice(1).some((part) => part.startsWith(q));

/** Matching commands for the current draft, alphabetically; matches on the part after a plugin's name come last. */
export function slashMatches<C extends { name: string }>(text: string, list: C[]): C[] {
  const q = slashQuery(text)?.toLowerCase();
  if (q === undefined) return [];
  return list
    .filter((c) => starts(c, q) || startsPart(c, q))
    .sort((a, b) => Number(starts(b, q)) - Number(starts(a, q)) || a.name.localeCompare(b.name));
}

/**
 * A typed line as a command plus its arguments (`/btw why is auth slow?`). The command is an
 * exact name or a unique prefix; anything else is null. `args` is "" when nothing follows it.
 */
export function parseSlash<C extends { name: string }>(text: string, list: C[]): { command: C; args: string } | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return null;
  const space = trimmed.search(/\s/);
  const name = (space < 0 ? trimmed : trimmed.slice(0, space)).slice(1).toLowerCase();
  const args = space < 0 ? "" : trimmed.slice(space).trim();
  if (!name) return null;
  const exact = list.find((c) => c.name.toLowerCase() === name);
  if (exact) return { command: exact, args };
  const matches = slashMatches(`/${name}`, list);
  const prefixed = matches.filter((c) => starts(c, name));
  const only = prefixed.length ? prefixed : matches;
  return only.length === 1 ? { command: only[0]!, args } : null;
}

/**
 * Tab in the composer: fills the command the draft is heading for.
 *
 * A unique match is filled (`/fo` → `/fork`); several matches extend to what they share
 * (`/m` → `/mode`). A name that is already complete stays as it is, and so does a draft whose
 * matches share nothing more. Null means there is nothing to complete.
 */
export function slashCompletion<C extends { name: string }>(text: string, list: C[]): { value: string; candidates: C[] } | null {
  const q = slashQuery(text);
  if (q === null || q === "") return null;
  const candidates = slashMatches(text, list);
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return { value: `/${candidates[0]!.name}`, candidates };
  const shared = longestCommonPrefix(candidates.map((c) => c.name));
  return { value: shared.length > q.length ? `/${shared}` : `/${q}`, candidates };
}
