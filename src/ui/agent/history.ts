// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
/**
 * Prompt history, as in a shell: Up in an empty box recalls what you sent before, Up/Down
 * walk it, and walking past the newest entry gives back what you had been typing. Each agent has
 * its own.
 */
import type { TimelineEntry } from "../../paseo/timeline";

export const HISTORY_MAX = 200;
/** Agents whose prompts are kept, so the saved file does not grow for ever. */
const HISTORY_AGENTS = 100;

/** Prompts per agent, newest first; the agent written to last is last. */
export type Histories = Record<string, readonly string[]>;

/** History is newest first. Blank text and a repeat of the newest entry are not recorded. */
export function pushHistory(history: readonly string[], text: string, max = HISTORY_MAX): readonly string[] {
  const entry = text.trim();
  if (!entry || history[0] === entry) return history;
  return [entry, ...history].slice(0, max);
}

/** Records a prompt for one agent. */
export function recordPrompt(all: Histories, key: string, text: string): Histories {
  const { [key]: before = [], ...others } = all;
  const history = pushHistory(before, text);
  return history === before ? all : Object.fromEntries([...Object.entries(others).slice(1 - HISTORY_AGENTS), [key, history]]);
}

/** What was sent from here, then your other messages in the conversation: from another device, or before this was kept. */
export function promptsOf(sent: readonly string[] = [], entries: readonly TimelineEntry[] = []): readonly string[] {
  const out = new Set(sent);
  for (const { item } of entries.toReversed()) if (item.type === "user_message" && item.text.trim()) out.add(item.text.trim());
  return out.size === sent.length ? sent : [...sent, ...[...out].filter((text) => !sent.includes(text))];
}

/** Where the walk is: an index into the history (0 = newest) and the text to come back to. */
export interface Browse {
  index: number;
  draft: string;
}

export interface BrowseStep {
  /** What the box should now show. */
  text: string;
  /** null once the walk is back at the draft. */
  state: Browse | null;
}

/** One step through the history, or null when there is nowhere to go. */
export function browseHistory(history: readonly string[], state: Browse | null, dir: "older" | "newer", draft: string): BrowseStep | null {
  if (dir === "older") {
    if (!state) return history.length ? { text: history[0]!, state: { index: 0, draft } } : null;
    const index = state.index + 1;
    return index < history.length ? { text: history[index]!, state: { ...state, index } } : null;
  }
  if (!state) return null;
  const index = state.index - 1;
  return index >= 0 ? { text: history[index]!, state: { ...state, index } } : { text: state.draft, state: null };
}

/** Whether Up/Down should walk the history rather than move inside the text. */
export function shouldBrowse(dir: "older" | "newer", text: string, cursor: number, browsing: boolean): boolean {
  if (!browsing) return dir === "older" && text.length === 0;
  const row = text.slice(0, cursor).split("\n").length - 1;
  const last = text.split("\n").length - 1;
  return dir === "older" ? row === 0 : row === last;
}
