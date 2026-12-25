import type { PaseoAgent } from "@getpaseo/client";
import type { HostTerminal } from "../../stores/session";
import { parseTab } from "./layout-model";
import { useTheme } from "../../theme/theme";
import { truncate } from "../text";
import { TOUCH } from "../../util/touch";

const MAX_LABEL = 28;
/** Room for each overflow arrow: wide enough to hit with a finger on touch screens. */
const MORE_COLS = TOUCH ? 4 : 2;

interface TabSpec {
  id: string;
  label: string;
  width: number;
}

/**
 * Picks the window of tabs that fits `width`, always containing the active tab.
 * Exported for tests.
 */
export function fitTabs(specs: TabSpec[], activeIndex: number, width: number): { start: number; end: number } {
  if (specs.length === 0) return { start: 0, end: 0 };
  const a = Math.max(0, activeIndex);
  let start = a;
  let end = a + 1;
  let used = specs[a]!.width;
  const budget = width - 2 * MORE_COLS; // room for ‹ › overflow markers
  while (end < specs.length && used + specs[end]!.width <= budget) used += specs[end++]!.width;
  while (start > 0 && used + specs[start - 1]!.width <= budget) used += specs[--start]!.width;
  return { start, end };
}

/** What a tab is called. A terminal goes by the title its program set, like in Paseo. */
export function tabTitle(id: string, agents: Record<string, PaseoAgent>, terminals: Record<string, HostTerminal>): string {
  const { kind, ref } = parseTab(id);
  if (kind === "terminal") return terminals[ref]?.title?.trim() || terminals[ref]?.name || "Terminal";
  return agents[ref]?.title || "Untitled agent";
}

/** Tabs that do not fit are one click away. */
function More({ glyph, onPress }: { glyph: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <box width={MORE_COLS} flexShrink={0} alignItems="center" onMouseDown={onPress}>
      <text fg={t.accent}>{glyph}</text>
    </box>
  );
}

/** Quiet tab row: plain titles, the active one on a raised background. A dot only when an agent is busy or needs you. */
export function TabBar(props: {
  tabs: string[];
  active: string | null;
  agents: Record<string, PaseoAgent>;
  terminals: Record<string, HostTerminal>;
  width: number;
  focused: boolean;
  pickerOpen: boolean;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onNew: () => void;
}) {
  const t = useTheme();
  const { tabs, active, agents, width } = props;
  const specs: TabSpec[] = tabs.map((id) => {
    const label = truncate(tabTitle(id, agents, props.terminals), TOUCH ? Math.max(8, Math.min(MAX_LABEL, width - 19)) : MAX_LABEL);
    return { id, label, width: [...label].length + 4 + 1 };
  });
  const { start, end } = fitTabs(specs, tabs.indexOf(active ?? ""), width - 3);

  return (
    <box height={TOUCH ? 2 : 1} flexShrink={0} flexDirection="row">
      {start > 0 ? <More glyph="‹" onPress={() => props.onSelect(specs[start - 1]!.id)} /> : null}
      {specs.slice(start, end).map((s) => {
        const agent = agents[s.id];
        const isActive = s.id === active && !props.pickerOpen;
        const terminal = parseTab(s.id).kind === "terminal";
        const dot = terminal ? (isActive ? t.accent : t.muted) : agent?.requiresAttention ? t.warning : agent?.status === "running" ? t.info : null;
        return (
          <box key={s.id} flexDirection="row" marginRight={1} backgroundColor={isActive ? t.raised : undefined} onMouseDown={() => props.onSelect(s.id)}>
            <text wrapMode="none">
              <span fg={dot ?? t.subtle}>{terminal ? " ❯" : dot ? " ●" : "  "}</span>
              <span fg={isActive ? t.text : t.subtle}>{` ${s.label} `}</span>
            </text>
          </box>
        );
      })}
      {end < specs.length ? <More glyph="›" onPress={() => props.onSelect(specs[end]!.id)} /> : null}
      <box backgroundColor={props.pickerOpen ? t.raised : undefined} onMouseDown={props.onNew}>
        <text fg={props.pickerOpen ? t.text : t.subtle}>{" + "}</text>
      </box>
    </box>
  );
}
