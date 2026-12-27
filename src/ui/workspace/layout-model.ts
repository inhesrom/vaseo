/**
 * Pure model of a workspace's main area: a tree of splits whose leaves each have their own
 * tabs. Tab ids are strings; an agent's tab is its agent id, other kinds carry a prefix.
 */
import { closeTab, emptyTabs, openTab, pruneTabs, type WorkspaceTabs } from "./tabs-model";

export interface Leaf {
  type: "leaf";
  id: string;
  tabs: WorkspaceTabs;
}
/** `row` puts the two sides next to each other, `column` one above the other. */
export interface Split {
  type: "split";
  id: string;
  dir: "row" | "column";
  /** Share of the space the first side gets. */
  ratio: number;
  a: LayoutNode;
  b: LayoutNode;
}
export type LayoutNode = Leaf | Split;
export interface Layout {
  root: LayoutNode;
  /** Id of the focused leaf. */
  focus: string;
  /** Only the focused leaf shows. */
  zoom: boolean;
  /** For new ids; never reused, so React keys stay unique. */
  next: number;
}
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type TabKind = "agent" | "terminal" | "file" | "diff" | "pr";
const PREFIX = { terminal: "term:", file: "file:", diff: "diff:", pr: "pr:" } as const;
export const tabId = (kind: Exclude<TabKind, "agent">, ref = "") => PREFIX[kind] + ref;
export function parseTab(id: string): { kind: TabKind; ref: string } {
  for (const [kind, prefix] of Object.entries(PREFIX)) if (id.startsWith(prefix)) return { kind: kind as TabKind, ref: id.slice(prefix.length) };
  return { kind: "agent", ref: id };
}

/** Agents and terminals have names of their own; other tabs are called after what they show. */
export const canRename = (id: string) => ["agent", "terminal"].includes(parseTab(id).kind);

export const single = (tabs: WorkspaceTabs = emptyTabs()): Layout => ({ root: { type: "leaf", id: "l0", tabs }, focus: "l0", zoom: false, next: 1 });

export const leaves = (node: LayoutNode): Leaf[] => (node.type === "leaf" ? [node] : [...leaves(node.a), ...leaves(node.b)]);
export const findLeaf = (l: Layout, id: string) => leaves(l.root).find((x) => x.id === id);
export const focusedLeaf = (l: Layout): Leaf => findLeaf(l, l.focus) ?? leaves(l.root)[0]!;

const mapNode = (node: LayoutNode, id: string, fn: (n: LayoutNode) => LayoutNode): LayoutNode => {
  if (node.id === id) return fn(node);
  if (node.type === "leaf") return node;
  const a = mapNode(node.a, id, fn);
  const b = mapNode(node.b, id, fn);
  return a === node.a && b === node.b ? node : { ...node, a, b };
};

/** Removes a leaf; its sibling takes the space. Null when it was the last one. */
function without(node: LayoutNode, id: string): LayoutNode | null {
  if (node.id === id) return null;
  if (node.type === "leaf") return node;
  const a = without(node.a, id);
  const b = without(node.b, id);
  if (!a) return b;
  if (!b) return a;
  return a === node.a && b === node.b ? node : { ...node, a, b };
}

/** Sets a leaf's tabs as they are, even when empty. */
export const withTabs = (l: Layout, id: string, tabs: WorkspaceTabs): Layout => ({ ...l, root: mapNode(l.root, id, (n) => ({ ...(n as Leaf), tabs })) });

export function focusLeaf(l: Layout, id: string): Layout {
  return l.focus === id || !findLeaf(l, id) ? l : { ...l, focus: id };
}

/** Applies a tab change to one leaf. A leaf that loses its last tab closes, unless it is the only one. */
export function updateLeaf(l: Layout, id: string, fn: (t: WorkspaceTabs) => WorkspaceTabs): Layout {
  const leaf = findLeaf(l, id);
  if (!leaf) return l;
  const tabs = fn(leaf.tabs);
  if (tabs === leaf.tabs) return l;
  if (tabs.tabs.length === 0 && leaf.tabs.tabs.length > 0 && leaves(l.root).length > 1) return closeLeaf(l, id);
  return { ...l, root: mapNode(l.root, id, (n) => ({ ...(n as Leaf), tabs })) };
}

export function closeLeaf(l: Layout, id: string = l.focus): Layout {
  const all = leaves(l.root);
  if (all.length === 1) return l;
  const i = all.findIndex((x) => x.id === id);
  if (i < 0) return l;
  const root = without(l.root, id)!;
  const focus = l.focus === id ? (all[i - 1] ?? all[i + 1])!.id : l.focus;
  return { ...l, root, focus, zoom: false };
}

/** Splits the focused leaf; the new side shows `tab` (or the same tab) and takes the focus. */
export function splitLeaf(l: Layout, dir: Split["dir"], tab?: string | null): Layout {
  const from = focusedLeaf(l);
  const show = tab === undefined ? from.tabs.active : tab;
  const leaf: Leaf = { type: "leaf", id: `l${l.next}`, tabs: show ? openTab(emptyTabs(), show) : emptyTabs() };
  const root = mapNode(l.root, from.id, (n) => ({ type: "split", id: `s${l.next}`, dir, ratio: 0.5, a: n, b: leaf }));
  return { root, focus: leaf.id, zoom: false, next: l.next + 1 };
}

export function setRatio(l: Layout, splitId: string, ratio: number): Layout {
  const r = Math.min(0.9, Math.max(0.1, ratio));
  return { ...l, root: mapNode(l.root, splitId, (n) => (n.type === "split" ? { ...n, ratio: r } : n)) };
}

/** Changes the size of the focused leaf by moving the nearest divider in that direction. */
export function resizeFocused(l: Layout, dir: Split["dir"], delta: number): Layout {
  const path = pathTo(l.root, l.focus);
  for (let i = path.length - 1; i >= 0; i--) {
    const s = path[i]!;
    if (s.dir === dir) return setRatio(l, s.id, s.ratio + (leaves(s.a).some((x) => x.id === l.focus) ? delta : -delta));
  }
  return l;
}
function pathTo(node: LayoutNode, id: string): Split[] {
  if (node.type === "leaf") return [];
  if (leaves(node.a).some((x) => x.id === id)) return [node, ...pathTo(node.a, id)];
  if (leaves(node.b).some((x) => x.id === id)) return [node, ...pathTo(node.b, id)];
  return [];
}

export const equalize = (l: Layout): Layout => {
  const even = (n: LayoutNode): LayoutNode => (n.type === "leaf" ? n : { ...n, ratio: weight(n.a, n.dir) / (weight(n.a, n.dir) + weight(n.b, n.dir)), a: even(n.a), b: even(n.b) });
  const weight = (n: LayoutNode, dir: Split["dir"]): number => (n.type === "split" && n.dir === dir ? weight(n.a, dir) + weight(n.b, dir) : 1);
  return { ...l, root: even(l.root) };
};

/** Row splits spend one column on a divider; in column splits the lower tab bar is the divider. */
export function splitSizes(s: Split, width: number, height: number): { a: Rect; b: Rect } {
  if (s.dir === "row") {
    const a = Math.max(1, Math.min(width - 2, Math.round((width - 1) * s.ratio)));
    return { a: { x: 0, y: 0, width: a, height }, b: { x: a + 1, y: 0, width: width - a - 1, height } };
  }
  const a = Math.max(1, Math.min(height - 1, Math.round(height * s.ratio)));
  return { a: { x: 0, y: 0, width, height: a }, b: { x: 0, y: a, width, height: height - a } };
}

export function leafRects(node: LayoutNode, area: Rect): Map<string, Rect> {
  if (node.type === "leaf") return new Map([[node.id, area]]);
  const { a, b } = splitSizes(node, area.width, area.height);
  const at = (r: Rect): Rect => ({ x: area.x + r.x, y: area.y + r.y, width: r.width, height: r.height });
  return new Map([...leafRects(node.a, at(a)), ...leafRects(node.b, at(b))]);
}

/** The leaf next to the focused one, or null at the edge. Prefers the one level with its top-left. */
export function neighbour(l: Layout, dir: "left" | "right" | "up" | "down", area: Rect): string | null {
  const rects = leafRects(l.root, area);
  const me = rects.get(l.focus);
  if (!me) return null;
  let best: { id: string; gap: number; off: number } | null = null;
  for (const [id, r] of rects) {
    if (id === l.focus) continue;
    const gap = dir === "left" ? me.x - (r.x + r.width) : dir === "right" ? r.x - (me.x + me.width) : dir === "up" ? me.y - (r.y + r.height) : r.y - (me.y + me.height);
    if (gap < 0) continue;
    const across = dir === "left" || dir === "right";
    const overlap = across ? Math.min(me.y + me.height, r.y + r.height) - Math.max(me.y, r.y) : Math.min(me.x + me.width, r.x + r.width) - Math.max(me.x, r.x);
    if (overlap <= 0) continue;
    const off = across ? Math.abs(r.y - me.y) : Math.abs(r.x - me.x);
    if (!best || gap < best.gap || (gap === best.gap && off < best.off)) best = { id, gap, off };
  }
  return best?.id ?? null;
}

export function cycleLeaf(l: Layout, delta: number): Layout {
  const all = leaves(l.root);
  const i = all.findIndex((x) => x.id === l.focus);
  return focusLeaf(l, all[(i + delta + all.length) % all.length]!.id);
}

/** Focuses the leaf already showing `tab` (its own first), or null when it is open nowhere. */
export function revealTab(l: Layout, tab: string): Layout | null {
  const leaf = [focusedLeaf(l), ...leaves(l.root)].find((x) => x.tabs.tabs.includes(tab));
  return leaf ? updateLeaf(focusLeaf(l, leaf.id), leaf.id, (t) => openTab(t, tab)) : null;
}

/** Drops tabs whose subject is gone, in every leaf. */
export function pruneLayout(l: Layout, alive: (tab: string) => boolean): Layout {
  let next = l;
  for (const leaf of leaves(l.root)) next = updateLeaf(next, leaf.id, (t) => pruneTabs(t, alive));
  return next;
}
export const closeEverywhere = (l: Layout, tab: string): Layout => {
  let next = l;
  for (const leaf of leaves(l.root)) next = updateLeaf(next, leaf.id, (t) => closeTab(t, tab));
  return next;
};

/** Checks a layout read from disk; anything malformed is dropped rather than trusted. */
export function sanitizeLayout(raw: unknown): Layout | null {
  const seen = new Set<string>();
  const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
  const node = (v: any, depth: number): LayoutNode | null => {
    if (!v || typeof v.id !== "string" || seen.has(v.id) || depth > 12) return null;
    seen.add(v.id);
    if (v.type === "leaf") {
      const t = v.tabs;
      if (!t || !strings(t.tabs) || !strings(t.mru)) return null;
      return { type: "leaf", id: v.id, tabs: { tabs: t.tabs, mru: t.mru, active: t.tabs.includes(t.active) ? t.active : (t.tabs[0] ?? null) } };
    }
    if (v.type !== "split" || (v.dir !== "row" && v.dir !== "column") || typeof v.ratio !== "number") return null;
    const a = node(v.a, depth + 1);
    const b = node(v.b, depth + 1);
    return a && b ? { type: "split", id: v.id, dir: v.dir, ratio: Math.min(0.9, Math.max(0.1, v.ratio || 0.5)), a, b } : null;
  };
  const r = raw as Partial<Layout> | null;
  const root = node(r?.root, 0);
  if (!root) return null;
  const all = leaves(root);
  const used = [...seen].map((id) => Number(id.slice(1))).filter(Number.isFinite);
  return { root, focus: all.some((x) => x.id === r!.focus) ? r!.focus! : all[0]!.id, zoom: false, next: Math.max(0, ...used) + 1 };
}
