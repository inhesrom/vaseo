// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { TextAttributes, type BoxRenderable } from "@opentui/core";
import { useEffect, useRef, useState } from "react";
import type { PaseoAgent } from "@getpaseo/client";
import type { HostTerminal } from "../../stores/session";
import { canRename, parseTab } from "./layout-model";
import { useTheme, type Theme } from "../../theme/theme";
import { truncate } from "../text";
import { TOUCH } from "../../util/touch";

const MAX_LABEL = 28;
/** Room for each overflow arrow: wide enough to hit with a finger on touch screens. */
const MORE_COLS = TOUCH ? 4 : 2;
/** How often a tab held at the end of a full bar moves on past the tabs that do not fit. */
const EDGE_MS = 250;

interface TabSpec {
  id: string;
  label: string;
  width: number;
}

/**
 * Picks the window of tabs that fits `width`, always containing the active tab. It starts at `from`
 * where it can, so that opening a tab that is on screen does not move the others.
 * Exported for tests.
 */
export function fitTabs(specs: TabSpec[], activeIndex: number, width: number, from = activeIndex): { start: number; end: number } {
  if (specs.length === 0) return { start: 0, end: 0 };
  const a = Math.max(0, activeIndex);
  let start = Math.max(0, Math.min(from, a));
  let end = a + 1;
  let used = specs.slice(start, end).reduce((n, s) => n + s.width, 0);
  const budget = width - 2 * MORE_COLS; // room for ‹ › overflow markers
  while (start < a && used > budget) used -= specs[start++]!.width;
  while (end < specs.length && used + specs[end]!.width <= budget) used += specs[end++]!.width;
  while (start > 0 && used + specs[start - 1]!.width <= budget) used += specs[--start]!.width;
  return { start, end };
}

/**
 * Which place a dragged tab takes among the others on screen, from where its left edge is. The others
 * are taken as if it were not there, so the answer does not depend on where it is now and cannot flicker.
 */
export function dropSlot(others: number[], left: number): number {
  let edge = 0;
  let slot = 0;
  for (const width of others) {
    if (left < edge + width / 2) break;
    edge += width;
    slot++;
  }
  return slot;
}

/** What a tab is called. A terminal goes by the title its program set, like in Paseo. */
export function tabTitle(id: string, agents: Record<string, PaseoAgent>, terminals: Record<string, HostTerminal>, prNumber?: number): string {
  const { kind, ref } = parseTab(id);
  if (kind === "terminal") return terminals[ref]?.title?.trim() || terminals[ref]?.name || "Terminal";
  if (kind === "file" || kind === "diff") return ref.split("/").pop() || ref;
  if (kind === "pr") return prNumber ? `PR ${prNumber}` : "Pull request";
  return agents[ref]?.title || "Untitled agent";
}

/** Mark in front of a tab's name: what kind it is, or how its agent is doing. */
function tabMark(id: string, agents: Record<string, PaseoAgent>, t: Theme): { glyph: string; color: string } {
  const { kind, ref } = parseTab(id);
  if (kind === "terminal") return { glyph: "❯", color: t.term };
  if (kind === "file") return { glyph: "≡", color: t.muted };
  if (kind === "diff") return { glyph: "±", color: t.success };
  if (kind === "pr") return { glyph: "◆", color: t.accent };
  const a = agents[ref];
  if (a?.pendingPermissions?.length) return { glyph: "▲", color: t.warning };
  if (a?.status === "running") return { glyph: "●", color: t.info };
  if (a?.status === "error") return { glyph: "✗", color: t.error };
  if (a?.requiresAttention) return { glyph: "●", color: t.success };
  return { glyph: "○", color: t.subtle };
}

/** Tabs that do not fit are one click away. */
function More({ glyph, onPress }: { glyph: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <box width={MORE_COLS} flexShrink={0} alignItems="center" onMouseDown={(e) => {
      e.stopPropagation();
      onPress();
    }}>
      <text fg={t.accent}>{glyph}</text>
    </box>
  );
}

/** The split's tabs. The open one shares the background of what it shows. */
export function TabBar(props: {
  tabs: string[];
  active: string | null;
  agents: Record<string, PaseoAgent>;
  terminals: Record<string, HostTerminal>;
  prNumber?: number;
  width: number;
  height: number;
  /** Background of the split below. */
  background: string;
  focused: boolean;
  pickerOpen: boolean;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onRename: (id: string) => void;
  onNew: () => void;
  /** Puts a tab at another index. Without it tabs cannot be dragged. */
  onMove?: (id: string, to: number) => void;
}) {
  const t = useTheme();
  const { tabs, active, agents, width, height } = props;
  const specs: TabSpec[] = tabs.map((id) => {
    const label = truncate(tabTitle(id, agents, props.terminals, props.prNumber), Math.max(6, Math.min(MAX_LABEL, width - (TOUCH ? 19 : 14))));
    return { id, label, width: [...label].length + 5 };
  });
  const before = useRef<number | undefined>(undefined);
  const { start, end } = fitTabs(specs, tabs.indexOf(active ?? ""), width - 3, before.current);
  before.current = start;

  // ── Dragging ──
  const bar = useRef<BoxRenderable>(null);
  /** The pressed tab, where in it the pointer took hold, and where the pointer is, in columns of the bar. */
  const held = useRef<{ id: string; grab: number; x: number } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const shown = specs.slice(start, end);
  const first = start > 0 ? MORE_COLS : 0;
  const right = first + shown.reduce((n, s) => n + s.width, 0);
  const column = (x: number) => x - (bar.current?.x ?? 0);
  const release = () => {
    held.current = null;
    setDragging(null);
  };
  /** Held against an arrow, a tab goes on past the ones that are out of sight; the bar follows it. */
  const pastEdge = () => {
    const h = held.current;
    if (!h || !tabs.includes(h.id)) return release();
    if (start > 0 && h.x < first) props.onMove?.(h.id, start - 1);
    else if (end < specs.length && h.x >= right) props.onMove?.(h.id, end);
  };
  const live = useRef(pastEdge);
  live.current = pastEdge;
  useEffect(() => {
    if (!dragging) return;
    const timer = setInterval(() => live.current(), EDGE_MS);
    return () => clearInterval(timer);
  }, [dragging]);

  return (
    <box ref={bar} height={height} width={width} flexShrink={0} flexDirection="row" backgroundColor={t.panel} overflow="hidden"
      onMouseDrag={(e) => {
        const h = held.current;
        if (!h || !props.onMove) return;
        e.stopPropagation();
        h.x = column(e.x);
        setDragging(h.id);
        props.onMove(h.id, start + dropSlot(shown.filter((s) => s.id !== h.id).map((s) => s.width), h.x - h.grab - first));
      }}
      onMouseUp={release}
      onMouseDragEnd={release}>
      {start > 0 ? <More glyph="‹" onPress={() => props.onSelect(specs[start - 1]!.id)} /> : null}
      {shown.map((s, i) => {
        const on = s.id === active && !props.pickerOpen;
        const mark = tabMark(s.id, agents, t);
        return (
          <box key={s.id} id={`tab-${s.id}`} width={s.width} height={height} flexShrink={0} backgroundColor={dragging === s.id ? t.element : on ? props.background : undefined}
            onMouseDown={(e) => {
              e.stopPropagation();
              if (e.button === 1) props.onClose(s.id);
              else if (e.button === 2) canRename(s.id) && props.onRename(s.id);
              else {
                const x = column(e.x);
                held.current = { id: s.id, grab: x - first - shown.slice(0, i).reduce((n, o) => n + o.width, 0), x };
                props.onSelect(s.id);
              }
            }}>
            {/* Selectable text would take the drag for a selection. */}
            <text wrapMode="none" selectable={false}>
              <span fg={props.focused ? t.accent : t.border}>{on ? "▌" : " "}</span>
              <span fg={on || mark.color === t.warning ? mark.color : mark.color === t.info ? t.info : t.subtle}>{`${mark.glyph} `}</span>
              <span fg={on ? t.text : t.muted} attributes={on && props.focused ? TextAttributes.BOLD : TextAttributes.NONE}>{s.label}</span>
            </text>
          </box>
        );
      })}
      {end < specs.length ? <More glyph="›" onPress={() => props.onSelect(specs[end]!.id)} /> : null}
      <box width={TOUCH ? 4 : 3} height={height} flexShrink={0} alignItems="center" onMouseDown={(e) => {
        e.stopPropagation();
        props.onNew();
      }}>
        <text fg={props.pickerOpen ? t.text : t.subtle}>{"+"}</text>
      </box>
    </box>
  );
}
