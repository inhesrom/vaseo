// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
/**
 * Pure reducer that folds a fetched timeline page plus live `agent_stream`
 * events into a flat list of renderable entries.
 *
 * Live semantics observed from the daemon (v0.16):
 *  - assistant_message / reasoning arrive as text deltas → append to the open entry
 *  - tool_call arrives repeatedly with the same callId → upsert in place
 *  - todo is a full snapshot → replace the turn's previous todo
 *  - user_message may echo an optimistic message → dedupe by (client)messageId
 * Fetched pages are already merged by the daemon, so they hydrate directly.
 *
 * After a gap only what is new is fetched (`resumeCursor`, `mergeNewer`). Live events that arrive
 * while a page is on its way are held, and applied on top of it.
 */
import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";

export interface TimelineEntry {
  key: string;
  item: AgentTimelineItem;
  turnId?: string;
  timestamp?: string;
  /** The daemon's position of its first part. Unknown for what did not come with one. */
  seq?: number;
}

export type TurnState = "idle" | "running";

export interface TimelineState {
  /** Null when what is loaded cannot be continued and has to be read again in full. */
  epoch: string | null;
  /** Highest daemon seq folded in; live events at or below it are duplicates. */
  lastSeq: number;
  entries: TimelineEntry[];
  turn: TurnState;
  lastError: string | null;
  /** Something may be missing; the owner must refetch. */
  stale: boolean;
  /** Live events waiting for the page that is being fetched. */
  held: StreamEnvelope[];
  hasOlder: boolean;
  loading: boolean;
  loadingOlder: boolean;
  /** Cursor of the oldest loaded entry, for paging backwards. */
  startCursor: TimelineCursor | null;
}

export interface TimelineCursor {
  epoch: string;
  seq: number;
}

export const emptyTimeline = (): TimelineState => ({
  epoch: null,
  lastSeq: -1,
  entries: [],
  turn: "idle",
  lastError: null,
  stale: false,
  held: [],
  hasOlder: false,
  loading: true,
  loadingOlder: false,
  startCursor: null,
});

let keyCounter = 0;
const nextKey = () => `e${++keyCounter}`;

export interface FetchedEntry {
  item: AgentTimelineItem;
  turnId?: string;
  timestamp?: string;
  seqStart?: number;
  seqEnd?: number;
  sourceSeqRanges?: { startSeq: number; endSeq: number }[];
}

export interface FetchedPage {
  epoch?: string | null;
  entries: FetchedEntry[];
  hasOlder?: boolean;
  startCursor?: TimelineCursor | null;
  endCursor?: TimelineCursor | null;
  hasNewer?: boolean;
  /** The cursor asked from was no longer good, and this is the latest page instead. */
  reset?: boolean;
  /** Messages that were taken back within the page's span. */
  retirements?: unknown[];
}

const toEntry = (e: FetchedEntry): TimelineEntry => ({ key: nextKey(), item: e.item, turnId: e.turnId, timestamp: e.timestamp, seq: e.seqStart });

const endOf = (page: FetchedPage, from: number) => Math.max(from, page.endCursor?.seq ?? -1, ...page.entries.map((e) => e.seqEnd ?? -1));

/** Applies what came in while the page was on its way, unless the page has it already. */
function release(state: TimelineState): TimelineState {
  return state.held.reduce<TimelineState>((s, env) => (env.epoch && s.epoch && env.epoch !== s.epoch ? s : applyStreamEvent(s, env)), { ...state, held: [], stale: false, loading: false });
}

export function hydrateTimeline(prev: TimelineState, page: FetchedPage): TimelineState {
  return release({
    ...prev,
    epoch: page.epoch ?? page.endCursor?.epoch ?? null,
    // An error from reading the history is over now that it is read.
    lastError: prev.epoch ? prev.lastError : null,
    lastSeq: endOf(page, -1),
    entries: page.entries.map(toEntry),
    hasOlder: page.hasOlder ?? false,
    startCursor: page.startCursor ?? null,
  });
}

/** The page could not be had: carries on with what comes in, until everything can be read again. */
export const loadFailed = (state: TimelineState, error: string): TimelineState => release({ ...state, epoch: null, lastError: error });

/** Where to read on from, or null when everything has to be read again. */
export function resumeCursor(state: TimelineState): TimelineCursor | null {
  const last = state.entries.at(-1);
  if (!state.epoch || !last || state.entries.some((e) => e.seq === undefined)) return null;
  // Text may have gone on growing, and comes whole or not at all.
  const open = last.item.type === "assistant_message" || last.item.type === "reasoning";
  return { epoch: state.epoch, seq: open ? last.seq! - 1 : state.lastSeq };
}

/** Whether a page read from `resumeCursor` can be added to what is there. */
export const continues = (page: FetchedPage) => !page.reset && !page.hasNewer && !page.retirements?.length && page.entries.every((e) => e.seqStart !== undefined);

/**
 * Adds a page read from `resumeCursor`. Its entries are whole: one that began earlier (a tool call
 * that finished meanwhile) takes the place of what is there of it.
 */
export function mergeNewer(prev: TimelineState, page: FetchedPage): TimelineState {
  const covers = (row: FetchedEntry, e: TimelineEntry) =>
    (row.sourceSeqRanges ?? [{ startSeq: row.seqStart!, endSeq: row.seqEnd ?? row.seqStart! }]).some((r) => e.seq! >= r.startSeq && e.seq! <= r.endSeq) || sameItem(row, e);
  const replaced = new Set<TimelineEntry>();
  const rows = page.entries.map((row) => {
    const old = prev.entries.filter((e) => covers(row, e));
    for (const e of old) replaced.add(e);
    return { ...toEntry(row), ...(old[0] ? { key: old[0].key } : {}) };
  });
  return release({
    ...prev,
    lastSeq: endOf(page, prev.lastSeq),
    entries: [...prev.entries.filter((e) => !replaced.has(e)), ...rows].sort((a, b) => a.seq! - b.seq!),
  });
}

/** The same thing by its own id; a live entry can carry the position of another part of it. */
function sameItem(row: FetchedEntry, e: TimelineEntry): boolean {
  const [a, b] = [row.item, e.item];
  if (a.type === "tool_call" && b.type === "tool_call") return a.callId === b.callId;
  if (a.type === "todo" && b.type === "todo") return !!row.turnId && row.turnId === e.turnId;
  return a.type === "user_message" && b.type === "user_message" && sameMessage(a, b);
}

type UserMessage = Extract<AgentTimelineItem, { type: "user_message" }>;
const sameMessage = (a: UserMessage, b: UserMessage) => (!!a.messageId && a.messageId === b.messageId) || (!!a.clientMessageId && a.clientMessageId === b.clientMessageId);

/** Prepends an older page fetched with direction "before". A different epoch means the history was replaced. */
export function prependOlder(prev: TimelineState, page: FetchedPage): TimelineState {
  const epoch = page.epoch ?? page.startCursor?.epoch ?? null;
  if (prev.epoch && epoch && epoch !== prev.epoch) return { ...prev, stale: true, loadingOlder: false };
  return {
    ...prev,
    entries: [...page.entries.map(toEntry), ...prev.entries],
    hasOlder: page.hasOlder ?? false,
    startCursor: page.startCursor ?? prev.startCursor,
    loadingOlder: false,
  };
}

/** Minimal shape of a timeline subscription event (PaseoAgentTimelineEvent). */
export interface StreamEnvelope {
  event: { type: string; [k: string]: any };
  seq?: number;
  epoch?: string;
  timestamp?: string;
}

export function applyStreamEvent(state: TimelineState, env: StreamEnvelope): TimelineState {
  const ev = env.event;
  switch (ev.type) {
    case "replacement":
    case "rewind":
      // Messages were changed or taken back: what is loaded is no longer what the daemon has.
      return { ...state, epoch: null, stale: true };
    case "subscription_restored":
      // History may have been missed while disconnected.
      return { ...state, stale: true };
    case "error":
      return { ...state, lastError: String(ev.error ?? "timeline error") };
    case "turn_started":
      return { ...state, turn: "running", lastError: null };
    case "turn_completed":
    case "turn_canceled":
      return { ...state, turn: "idle" };
    case "turn_failed":
      return { ...state, turn: "idle", lastError: String(ev.error ?? "turn failed") };
    case "timeline":
      break;
    default:
      return state;
  }

  if (state.stale || state.loading) return { ...state, held: [...state.held, env] };
  if (typeof env.seq === "number") {
    if (env.epoch && state.epoch && env.epoch !== state.epoch) return { ...state, epoch: null, stale: true, held: [env] };
    if (env.seq <= state.lastSeq) return state;
  }

  const item = ev.item as AgentTimelineItem;
  const entries = foldItem(state.entries, item, ev.turnId as string | undefined, env.timestamp, env.seq);
  return {
    ...state,
    entries,
    lastSeq: typeof env.seq === "number" ? env.seq : state.lastSeq,
  };
}

function foldItem(
  entries: TimelineEntry[],
  item: AgentTimelineItem,
  turnId: string | undefined,
  timestamp: string | undefined,
  seq: number | undefined,
): TimelineEntry[] {
  const last = entries[entries.length - 1];
  const push = () => [...entries, { key: nextKey(), item, turnId, timestamp, seq }];
  const replaceAt = (i: number, next: AgentTimelineItem) => {
    const copy = entries.slice();
    copy[i] = { ...copy[i]!, item: next };
    return copy;
  };

  switch (item.type) {
    case "assistant_message": {
      if (
        last?.item.type === "assistant_message" &&
        last.turnId === turnId &&
        (!item.messageId || !last.item.messageId || item.messageId === last.item.messageId)
      ) {
        return replaceAt(entries.length - 1, { ...last.item, text: last.item.text + item.text });
      }
      return push();
    }
    case "reasoning": {
      if (last?.item.type === "reasoning" && last.turnId === turnId) {
        return replaceAt(entries.length - 1, { ...last.item, text: last.item.text + item.text });
      }
      return push();
    }
    case "tool_call": {
      const i = findLastIndex(entries, (e) => e.item.type === "tool_call" && e.item.callId === item.callId);
      if (i >= 0) return replaceAt(i, { ...(entries[i]!.item as typeof item), ...item });
      return push();
    }
    case "todo": {
      const i = findLastIndex(entries, (e) => e.item.type === "todo" && e.turnId === turnId);
      if (i >= 0 && turnId) return replaceAt(i, item);
      return push();
    }
    case "user_message": {
      const i = findLastIndex(
        entries,
        (e) => e.item.type === "user_message" && sameMessage(item, e.item),
      );
      if (i >= 0) return replaceAt(i, item);
      return push();
    }
    default:
      return push();
  }
}

function findLastIndex<T>(arr: T[], pred: (v: T) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i--) if (pred(arr[i]!)) return i;
  return -1;
}
