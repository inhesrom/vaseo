// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { describe, expect, test } from "bun:test";
import { applyStreamEvent, emptyTimeline, hydrateTimeline, type StreamEnvelope } from "../src/paseo/timeline";

const tl = (item: any, seq: number, turnId = "t1"): StreamEnvelope => ({
  event: { type: "timeline", item, turnId },
  seq,
  epoch: "E",
});

const hydrated = () => hydrateTimeline(emptyTimeline(), { epoch: "E", entries: [{ item: { type: "user_message", text: "hi", messageId: "m1" }, seqStart: 0, seqEnd: 3 }] });

describe("timeline reducer", () => {
  test("hydrate sets lastSeq from seqEnd and clears loading", () => {
    const s = hydrated();
    expect(s.lastSeq).toBe(3);
    expect(s.loading).toBe(false);
    expect(s.entries).toHaveLength(1);
  });

  test("assistant deltas append into one entry", () => {
    let s = hydrated();
    s = applyStreamEvent(s, tl({ type: "assistant_message", text: "Hel", messageId: "a" }, 4));
    s = applyStreamEvent(s, tl({ type: "assistant_message", text: "lo", messageId: "a" }, 5));
    expect(s.entries).toHaveLength(2);
    expect((s.entries[1]!.item as any).text).toBe("Hello");
  });

  test("reasoning deltas append; a different type starts a new entry", () => {
    let s = hydrated();
    s = applyStreamEvent(s, tl({ type: "reasoning", text: "a" }, 4));
    s = applyStreamEvent(s, tl({ type: "reasoning", text: "b" }, 5));
    s = applyStreamEvent(s, tl({ type: "assistant_message", text: "x" }, 6));
    s = applyStreamEvent(s, tl({ type: "reasoning", text: "c" }, 7));
    expect(s.entries.map((e) => e.item.type)).toEqual(["user_message", "reasoning", "assistant_message", "reasoning"]);
    expect((s.entries[1]!.item as any).text).toBe("ab");
  });

  test("tool_call upserts by callId", () => {
    let s = hydrated();
    s = applyStreamEvent(s, tl({ type: "tool_call", callId: "c1", name: "Bash", status: "running", detail: { type: "shell", command: "" } }, 4));
    s = applyStreamEvent(s, tl({ type: "assistant_message", text: "x" }, 5));
    s = applyStreamEvent(s, tl({ type: "tool_call", callId: "c1", name: "Bash", status: "completed", detail: { type: "shell", command: "ls" } }, 6));
    expect(s.entries).toHaveLength(3);
    expect((s.entries[1]!.item as any).status).toBe("completed");
  });

  test("duplicate / old seq is ignored", () => {
    let s = hydrated();
    const before = s;
    s = applyStreamEvent(s, tl({ type: "assistant_message", text: "dup" }, 2));
    expect(s).toBe(before);
  });

  test("user_message echo dedupes by clientMessageId", () => {
    let s = hydrated();
    s = applyStreamEvent(s, tl({ type: "user_message", text: "q", clientMessageId: "c" }, 4));
    s = applyStreamEvent(s, tl({ type: "user_message", text: "q", clientMessageId: "c", messageId: "m2" }, 5));
    expect(s.entries).toHaveLength(2);
  });

  test("replacement / epoch change marks stale", () => {
    expect(applyStreamEvent(hydrated(), { event: { type: "replacement", epoch: "F" } }).stale).toBe(true);
    expect(applyStreamEvent(hydrated(), { ...tl({ type: "reasoning", text: "a" }, 9), epoch: "F" }).stale).toBe(true);
  });

  test("turn lifecycle", () => {
    let s = applyStreamEvent(hydrated(), { event: { type: "turn_started" } });
    expect(s.turn).toBe("running");
    s = applyStreamEvent(s, { event: { type: "turn_failed", error: "boom" } });
    expect(s.turn).toBe("idle");
    expect(s.lastError).toBe("boom");
  });
});

import { prependOlder } from "../src/paseo/timeline";

describe("timeline paging", () => {
  test("hydrate prefers the daemon end cursor and keeps the start cursor", () => {
    const s = hydrateTimeline(emptyTimeline(), {
      entries: [{ item: { type: "reasoning", text: "x" }, seqEnd: 5 }],
      startCursor: { epoch: "E", seq: 3 },
      endCursor: { epoch: "E", seq: 9 },
      hasOlder: true,
    });
    expect(s.lastSeq).toBe(9);
    expect(s.epoch).toBe("E");
    expect(s.startCursor).toEqual({ epoch: "E", seq: 3 });
  });

  test("prependOlder puts older entries first; epoch change marks stale", () => {
    const base = hydrateTimeline(emptyTimeline(), { epoch: "E", entries: [{ item: { type: "reasoning", text: "new" } }], hasOlder: true, startCursor: { epoch: "E", seq: 10 } });
    const p = prependOlder(base, { epoch: "E", entries: [{ item: { type: "reasoning", text: "old" } }], hasOlder: false, startCursor: { epoch: "E", seq: 1 } });
    expect(p.entries.map((e) => (e.item as any).text)).toEqual(["old", "new"]);
    expect(p.hasOlder).toBe(false);
    expect(p.startCursor?.seq).toBe(1);
    expect(prependOlder(base, { epoch: "F", entries: [] }).stale).toBe(true);
  });
});

import { continues, loadFailed, mergeNewer, resumeCursor, type FetchedEntry } from "../src/paseo/timeline";

describe("catching up", () => {
  const row = (seqStart: number, item: object, seqEnd = seqStart, ranges = [{ startSeq: seqStart, endSeq: seqEnd }]) => ({ item, turnId: "t1", seqStart, seqEnd, sourceSeqRanges: ranges }) as FetchedEntry;
  const page = (seq: number, ...entries: FetchedEntry[]) => ({ epoch: "E", entries, endCursor: { epoch: "E", seq }, startCursor: { epoch: "E", seq: entries[0]?.seqStart ?? seq } });
  const said = (text: string) => ({ type: "assistant_message", text });
  const call = (status: string) => ({ type: "tool_call", callId: "c", name: "Bash", status, error: null, detail: { type: "shell", command: "ls" } });
  const show = (s: { entries: { item: any }[] }) => s.entries.map(({ item }) => item.text ?? item.status);
  const base = () => hydrateTimeline(emptyTimeline(), page(3, row(1, { type: "user_message", text: "hi", messageId: "m" }), row(2, call("running")), row(3, said("Hel"))));

  test("reads on from the end, but takes text that was still growing again as a whole", () => {
    expect(resumeCursor(base())).toEqual({ epoch: "E", seq: 2 });
    expect(resumeCursor(applyStreamEvent(base(), tl(call("completed"), 4)))).toEqual({ epoch: "E", seq: 2 });
    expect(resumeCursor(applyStreamEvent(base(), tl({ type: "error", message: "x" }, 4)))).toEqual({ epoch: "E", seq: 4 });
    expect(resumeCursor(emptyTimeline())).toBeNull();
    expect(resumeCursor(applyStreamEvent(base(), { event: { type: "timeline", item: said("no position"), turnId: "t2" } }))).toBeNull();
  });

  test("what grew or finished meanwhile takes its old place, under its old key", () => {
    const before = base();
    const s = mergeNewer(before, page(6, row(2, call("completed"), 5, [{ startSeq: 2, endSeq: 2 }, { startSeq: 5, endSeq: 5 }]), row(3, said("Hello"), 4), row(6, said("Bye"))));
    expect(show(s)).toEqual(["hi", "completed", "Hello", "Bye"]);
    expect(s.entries.slice(0, 3).map((e) => e.key)).toEqual(before.entries.map((e) => e.key));
    expect(s.lastSeq).toBe(6);
    expect(mergeNewer(before, page(3)).entries).toEqual(before.entries); // nothing new
  });

  test("what comes in while a page is on its way is kept until it is there", () => {
    let s = applyStreamEvent({ ...base(), stale: true }, tl(said("lo"), 5));
    s = applyStreamEvent(s, tl(said("!"), 6));
    expect(show(s)).toEqual(["hi", "running", "Hel"]);
    s = mergeNewer(s, page(5, row(3, said("Hello"), 5))); // the page had one of the two
    expect(show(s)).toEqual(["hi", "running", "Hello!"]);
    expect([s.held.length, s.stale, s.lastSeq]).toEqual([0, false, 6]);
    // The first page of a conversation, the same.
    const first = hydrateTimeline(applyStreamEvent(emptyTimeline(), tl(said("lo"), 2)), page(1, row(1, said("Hel"))));
    expect(show(first)).toEqual(["Hello"]);
  });

  test("messages taken back, a reset or too much to catch up on mean reading it all again", () => {
    for (const type of ["rewind", "replacement"]) expect(resumeCursor(applyStreamEvent(base(), { event: { type } }))).toBeNull();
    const p = page(4, row(4, said("x")));
    expect([p, { ...p, reset: true }, { ...p, hasNewer: true }, { ...p, retirements: [{ seq: 4 }] }].map(continues)).toEqual([true, false, false, false]);
  });

  test("when the page cannot be had, new messages still show, and the next page starts afresh", () => {
    let s = loadFailed(applyStreamEvent({ ...base(), stale: true }, tl(said("lo"), 4)), "timed out");
    s = applyStreamEvent(s, tl(said("!"), 5));
    expect(show(s).at(-1)).toBe("Hello!");
    expect(s.lastError).toBe("timed out");
    expect(resumeCursor(s)).toBeNull();
    expect(hydrateTimeline(s, page(5, row(3, said("Hello!"), 5))).lastError).toBeNull();
  });
});
