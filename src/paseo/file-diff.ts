/**
 * One file's diff, worked out here. The daemon sends at most 2 MB of changes for a whole comparison
 * and marks the files after that "too_large", however small they are. It does send single files, and
 * what one commit did to one file, without that limit: enough to work out the rest.
 */
import { structuredPatch } from "diff";
import type { ChangesMode, DiffFile, DiffHunk } from "./changes";

/** Longest a comparison may take: it blocks the screen. */
const DIFF_MS = 400;

/** The lines of a text; the end of the last line does not start another. */
export function linesOf(text: string): string[] {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** The lines before a change, from the lines after it. Null when the change was not made to these lines. */
export function undo(after: string[], hunks: DiffHunk[]): string[] | null {
  const out: string[] = [];
  let at = 0;
  for (const h of hunks) {
    // A hunk that leaves no lines names the line before it.
    const start = h.newCount ? h.newStart - 1 : h.newStart;
    if (start < at || start > after.length) return null;
    for (const line of after.slice(at, start)) out.push(line);
    at = start;
    for (const l of h.lines) {
      if (l.type === "header") continue;
      if (l.type !== "remove" && after[at++] !== l.content) return null;
      if (l.type !== "add") out.push(l.content);
    }
  }
  for (const line of after.slice(at)) out.push(line);
  return out;
}

/** What changed between two texts, or null when that takes too long to find out. */
export function compare(before: string[], after: string[]): DiffHunk[] | null {
  if (!before.length && !after.length) return [];
  if (!before.length) return [{ oldStart: 0, oldCount: 0, newStart: 1, newCount: after.length, lines: after.map((content) => ({ type: "add", content })) }];
  if (!after.length) return [{ oldStart: 1, oldCount: before.length, newStart: 0, newCount: 0, lines: before.map((content) => ({ type: "remove", content })) }];
  const text = (lines: string[]) => lines.map((l) => `${l}\n`).join("");
  const patch = structuredPatch("", "", text(before), text(after), "", "", { context: 3, timeout: DIFF_MS });
  return patch?.hunks.map((h) => ({
    oldStart: h.oldStart,
    oldCount: h.oldLines,
    newStart: h.newStart,
    newCount: h.newLines,
    lines: h.lines.map((l) => ({ type: l[0] === "+" ? "add" as const : l[0] === "-" ? "remove" as const : "context" as const, content: l.slice(1) })),
  })) ?? null;
}

const count = (hunks: DiffHunk[], type: "add" | "remove") => hunks.reduce((n, h) => n + h.lines.filter((l) => l.type === type).length, 0);

/**
 * Whether these hunks can be the change the daemon counted. Two ways of comparing may pair lines
 * differently, but not disagree on how much longer the file got; git's way never finds fewer changes.
 */
export function agrees(file: Pick<DiffFile, "additions" | "deletions">, hunks: DiffHunk[]): boolean {
  const [add, del] = [count(hunks, "add"), count(hunks, "remove")];
  return add - del === file.additions - file.deletions && add <= file.additions;
}

export interface FileSources {
  /** The file in the working tree. */
  read: () => Promise<string[]>;
  /** What is not committed in this file; null when nothing is, undefined when the daemon left that out too. */
  uncommitted: () => Promise<DiffHunk[] | null | undefined>;
  /** The branch's commits that touched this file, newest first. */
  commits: () => Promise<string[]>;
  /** What one of those commits did to it. */
  commit: (sha: string) => Promise<DiffHunk[] | null>;
}

/** The hunks of a file the daemon left out, or null when they cannot be worked out with certainty. */
export async function fileHunks(file: DiffFile, mode: ChangesMode, from: FileSources): Promise<DiffHunk[] | null> {
  const found = await work(file, mode, from);
  return found && agrees(file, found) ? found : null;
}

async function work(file: DiffFile, mode: ChangesMode, from: FileSources): Promise<DiffHunk[] | null> {
  if (mode !== "base" && file.isNew) return compare([], await from.read());
  const commits = mode === "uncommitted" ? [] : await from.commits();
  if (mode === "base" && commits.length === 1) {
    // Exactly what this commit did, and the daemon coloured it.
    const only = await from.commit(commits[0]!);
    if (only && agrees(file, only)) return only;
  }
  const pending = await from.uncommitted();
  if (pending === undefined) return null;
  // A deleted file has nothing to read.
  const tree = await from.read().catch(() => []);
  const head = pending ? undo(tree, pending) : tree;
  if (!head) return null;
  const after = mode === "base" ? head : tree;
  if (file.isNew) return compare([], after);
  let before: string[] | null = head;
  for (const sha of commits) {
    const change = await from.commit(sha);
    before = change && before && undo(before, change);
    if (!before) return null;
  }
  return compare(before, after);
}

/** Failures in a row after which an earlier diff is no longer shown. While an agent is writing, one or two mean nothing. */
const MISSES = 3;

/** A refreshed list keeps the diffs worked out before for the same comparison. One that has changed since stays until its successor is there. */
export function keepWorkedOut(before: DiffFile[], now: DiffFile[], mode: ChangesMode): DiffFile[] {
  const known = new Map(before.filter((f) => f.workedOut?.mode === mode).map((f) => [f.path, f]));
  if (!known.size) return now;
  return now.map((f) => {
    const old = f.status === "too_large" ? known.get(f.path) : undefined;
    if (!old) return f;
    const same = old.additions === f.additions && old.deletions === f.deletions;
    return { ...f, status: old.status, hunks: old.hunks, workedOut: same ? old.workedOut : { ...old.workedOut!, at: 0 } };
  });
}

/** The file with what was found, or without when nothing was. */
export function withWorkedOut(f: DiffFile, mode: ChangesMode, hunks: DiffHunk[] | null, now: number): DiffFile {
  if (hunks) return { ...f, status: undefined, hunks, workedOut: { at: now, mode, misses: 0 } };
  const misses = (f.workedOut?.misses ?? 0) + 1;
  if (f.status !== "too_large" && misses < MISSES) return { ...f, workedOut: { at: 0, mode, misses } };
  return { ...f, status: "too_large", hunks: [], workedOut: { at: now, mode, misses } };
}
