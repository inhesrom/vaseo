// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { TextAttributes, type BoxRenderable } from "@opentui/core";
import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import { useEffect, useRef, useState } from "react";
import pkg from "../../../package.json";
import { CONFIG_DIR } from "../../config/paths";
import { IS_WEB } from "#platform";
import { clampArchiveDays, clampTextSize, defaultTextSize, SETTINGS_FILE, type Settings } from "../../config/settings";
import { daysText } from "../../archive-cleanup";
import { activeCommands } from "../../keyboard/dispatch";
import { keyLabel } from "../../keyboard/keys";
import { dialogCount, listMove, stepBy } from "../../keyboard/motions";
import { COMMANDS, selection } from "../../keyboard/commands";
import { conflictsOf, describeConflicts } from "../../keyboard/remap";
import { useApp, useSession, useSettings } from "../../stores/context";
import { THEMES } from "../../theme/themes";
import { COMPACT_COLS, TOUCH } from "../../util/touch";
import { Backdrop } from "./Overlay";
import { useTheme } from "../../theme/theme";
import { padEnd, truncate } from "../text";
import { GROUP_BY } from "../sidebar/model";
import { GROUP_LABELS } from "./GroupByModal";
import { usableProviders } from "./simple";

const SECTIONS = ["appearance", "agents", "hosts", "keyboard", "about"] as const;
type Section = (typeof SECTIONS)[number];
const TITLES: Record<Section, string> = { appearance: "Appearance", agents: "Agents", hosts: "Hosts", keyboard: "Keyboard", about: "About" };

interface Row {
  id: string;
  label: string;
  value: string;
  hint?: string;
  /** The hint is a problem. */
  warn?: boolean;
  /** ←/→/⏎ change the value. */
  change?: (dir: 1 | -1, count: number) => void;
}

const cycleIn = <T,>(list: readonly T[], cur: T, dir: number): T => list[(Math.max(0, list.indexOf(cur)) + dir + list.length) % list.length]!;
const onOff = (b: boolean) => (b ? "on" : "off");

export function SettingsModal({ initialSection, initialRow }: { initialSection?: string; initialRow?: string }) {
  const t = useTheme();
  const { ui, store, runtimes, settings: settingsStore } = useApp();
  const dims = useTerminalDimensions();
  const s = useSettings((x) => x.settings);
  const custom = useSettings((x) => x.customThemes);
  const hosts = useSession((x) => x.hosts);
  const hostOrder = useSession((x) => x.hostOrder);
  const activeHost = useSession((x) => x.activeHostId);
  const [section, setSection] = useState<Section>((SECTIONS as readonly string[]).includes(initialSection ?? "") ? (initialSection as Section) : "appearance");
  const [col, setCol] = useState<"nav" | "rows">(initialSection ? "rows" : "nav");
  const [row, setRow] = useState(() => Math.max(0, activeCommands().findIndex((c) => c.id === initialRow)));
  const [providers, setProviders] = useState<ReturnType<typeof usableProviders>>([]);

  useEffect(() => {
    const hostId = selection({ ui, store }).hostId;
    if (hostId) runtimes.get(hostId)?.providers().then((p) => setProviders(usableProviders(p))).catch(() => {});
  }, []);

  const set = (patch: Partial<Settings>) => settingsStore.actions.update(patch);
  // Read live settings inside change handlers: several keys can arrive before a re-render.
  const live = () => settingsStore.getState().settings;
  const themeNames = [...THEMES.map((x) => x.name), ...custom.map((x) => x.name)];
  const themeLabel = (n: string) => THEMES.find((x) => x.name === n)?.label ?? n;
  const provider = providers.find((p) => p.provider === s.agentDefaults.provider);

  const rows: Record<Section, Row[]> = {
    appearance: [
      { id: "theme", label: "Theme", value: themeLabel(s.theme), hint: `${themeNames.indexOf(s.theme) + 1}/${themeNames.length} · live preview`, change: (d) => set({ theme: cycleIn(themeNames, live().theme, d) }) },
      ...(IS_WEB ? [{ id: "textSize", label: "Text size", value: String(s.textSize ?? defaultTextSize()), hint: "this device only", change: (d: 1 | -1) => set({ textSize: clampTextSize((live().textSize ?? defaultTextSize()) + d) }) }] : []),
      { id: "transparent", label: "Transparent background", value: onOff(s.transparent), hint: "keep your terminal's own background", change: () => set({ transparent: !live().transparent }) },
      { id: "motion", label: "Animations", value: onOff(!s.reduceMotion), hint: "spinners, shimmer, skeletons", change: () => set({ reduceMotion: !live().reduceMotion }) },
      ...(TOUCH ? [] : [{ id: "keyHints", label: "Key hints", value: onOff(s.keyHints), hint: "what the keys do, above the status bar", change: () => set({ keyHints: !live().keyHints }) }]),
      { id: "thoughts", label: "Show thoughts in full", value: onOff(s.showThoughts), change: () => set({ showThoughts: !live().showThoughts }) },
      { id: "activity", label: "Expand finished activity", value: onOff(s.expandActivity), change: () => set({ expandActivity: !live().expandActivity }) },
      { id: "clearScreen", label: "Clear screen on /clear", value: onOff(s.clearScreen), hint: "off keeps earlier messages in view", change: () => set({ clearScreen: !live().clearScreen }) },
      { id: "panelSide", label: "Files & changes panel", value: s.panelSide === "left" ? "left" : "right", hint: "which side it opens on (C)", change: () => set({ panelSide: live().panelSide === "left" ? "right" : "left" }) },
      { id: "sidebar", label: "Sidebar width", value: s.sidebar, change: (d) => set({ sidebar: cycleIn(["narrow", "normal", "wide"] as const, live().sidebar, d) }) },
      { id: "groupBy", label: "Group workspaces by", value: GROUP_LABELS[s.groupBy].toLowerCase(), hint: "in the sidebar", change: (d) => set({ groupBy: cycleIn(GROUP_BY, live().groupBy, d) }) },
    ],
    agents: [
      {
        id: "provider",
        label: "Default provider",
        value: provider?.label ?? s.agentDefaults.provider ?? "same as current agent",
        hint: "until a workspace has an agent",
        change: (d) => {
          const ids = ["", ...providers.map((p) => p.provider)];
          const next = cycleIn(ids, live().agentDefaults.provider ?? "", d);
          set({ agentDefaults: { provider: next || undefined } });
        },
      },
      {
        id: "mode",
        label: "Default mode",
        value: provider?.modes.find((m) => m.id === s.agentDefaults.modeId)?.label ?? "provider default",
        hint: provider ? undefined : "pick a provider first",
        change: (d) => {
          if (!provider) return;
          const ids = ["", ...provider.modes.map((m) => m.id)];
          const next = cycleIn(ids, live().agentDefaults.modeId ?? "", d);
          set({ agentDefaults: { ...live().agentDefaults, modeId: next || undefined } });
        },
      },
      {
        id: "archiveDays",
        label: "Delete archived agents",
        value: s.archiveDays ? `after ${daysText(s.archiveDays)}` : "never",
        hint: TOUCH ? "for good" : "for good · 10→ adds ten",
        change: (d, n) => set({ archiveDays: clampArchiveDays(live().archiveDays + d * n) }),
      },
    ],
    hosts: [
      ...hostOrder.map((id) => {
        const h = hosts[id]!;
        return {
          id: `host:${id}`,
          label: h.config.label,
          value: id === activeHost ? "active" : h.connection.status,
          hint: h.config.url,
          change: () => {
            store.actions.setActiveHost(id);
            runtimes.setDefaultHost(id);
          },
        };
      }),
      { id: "add", label: "Add a host…", value: "", change: () => ui.actions.openModal({ kind: "addHost" }) },
    ],
    keyboard: activeCommands().map((c) => {
      const clash = s.keymap[c.id] ? describeConflicts(conflictsOf(c.id, c.keys, activeCommands(), COMMANDS)) : "";
      return {
        id: c.id,
        label: c.title,
        value: c.keys.map(keyLabel).join("  ") || "not set",
        hint: clash || (s.keymap[c.id] ? "changed" : c.id),
        warn: !!clash,
        change: () => ui.actions.openModal({ kind: "keys", command: c.id }),
      };
    }),
    about: [
      { id: "version", label: "vaseo", value: String((pkg as { version?: string }).version ?? "dev") },
      { id: "daemon", label: "Daemon", value: activeHost && hosts[activeHost]?.serverVersion ? `v${hosts[activeHost]!.serverVersion}` : "unknown", hint: activeHost ? hosts[activeHost]?.config.url : undefined },
      { id: "config", label: "Settings file", value: truncate(SETTINGS_FILE, 60) },
      { id: "themes", label: "Custom themes", value: truncate(`${CONFIG_DIR}/themes/*.json`, 60), hint: `${custom.length} loaded` },
    ],
  };
  const list = rows[section];
  const cur = Math.min(row, Math.max(0, list.length - 1));
  // Live navigation state for the key handler (fast key sequences).
  const nav = useRef({ section, col, row: cur, rows });
  nav.current.rows = rows;
  const setNav = (patch: Partial<{ section: Section; col: "nav" | "rows"; row: number }>) => {
    Object.assign(nav.current, patch);
    if (patch.section !== undefined) setSection(patch.section);
    if (patch.col !== undefined) setCol(patch.col);
    if (patch.row !== undefined) setRow(patch.row);
  };

  useKeyboard((k) => {
    const { section, col } = nav.current;
    const list = nav.current.rows[section];
    const cur = Math.min(nav.current.row, Math.max(0, list.length - 1));
    const n = dialogCount(k);
    if (n === null) return;
    if (k.name === "escape" || (k.name === "q" && col === "nav")) {
      if (col === "rows") return setNav({ col: "nav" });
      return ui.actions.closeModal();
    }
    if (col === "nav") {
      const i = SECTIONS.indexOf(section);
      if (k.name === "up" || k.name === "k") return setNav({ section: SECTIONS[stepBy(i, -n, SECTIONS.length)]!, row: 0 });
      if (k.name === "down" || k.name === "j") return setNav({ section: SECTIONS[stepBy(i, n, SECTIONS.length)]!, row: 0 });
      if (k.name === "return" || k.name === "right" || k.name === "l" || k.name === "tab") return setNav({ col: "rows" });
      return;
    }
    const to = listMove(k, cur, list.length - 1, 16, n, n > 1);
    if (to !== null) return setNav({ row: to });
    if (k.name === "tab" || (k.name === "left" && !list[cur]?.change)) return setNav({ col: "nav" });
    const r = list[cur];
    if (!r?.change) return;
    if (k.name === "left" || k.name === "h") return r.change(-1, n);
    if (k.name === "right" || k.name === "l" || k.name === "return" || k.name === "space") return r.change(1, n);
  });

  // On a phone the sections sit above the rows, and each row gets lines enough to tap.
  const compact = dims.width < COMPACT_COLS;
  const lines = compact ? 3 : TOUCH ? 2 : 1;
  const width = compact ? dims.width : Math.min(dims.width - 2, 118);
  const height = compact ? dims.height - 2 : Math.min(26, dims.height - 2);
  const navW = compact ? 0 : 16;
  const rowsW = width - navW - 5;
  const view = Math.max(1, Math.floor((height - (compact ? 7 : 4)) / lines));
  // Columns are sized from the panel and the widest value in this section, so a short
  // value ("● on") never reserves the space a long one needs — and hints get the rest.
  const labelCol = Math.min(26, Math.max(12, Math.floor(rowsW * 0.36)));
  const valueW = (r: Row) => (r.value === "on" || r.value === "off" ? 4 : [...r.value].length + (r.change ? 3 : 0));
  const valueCol = Math.min(Math.max(10, ...list.map(valueW)), Math.floor(rowsW * 0.48));
  const cols = compact
    ? { label: rowsW, value: Math.min(Math.max(8, ...list.map(valueW)), Math.floor(width * 0.55)), hint: 0 }
    : { label: labelCol, value: valueCol, hint: Math.max(0, rowsW - labelCol - valueCol - 2) };
  if (compact) cols.hint = Math.max(0, width - cols.value - 8);
  const boxes = useRef<Record<string, BoxRenderable | null>>({});
  /** On or beside a row's "‹", which goes back; a click anywhere else goes on. */
  const onBack = (id: string, x: number, y: number) => {
    const box = boxes.current[id];
    if (!box || (compact && y === box.y)) return false;
    return Math.abs(x - (box.x + (compact ? 2 : 1 + cols.label))) <= (TOUCH ? 2 : 1);
  };
  const start = Math.max(0, Math.min(cur - view + 1, list.length - view));
  return (
    <>
    <Backdrop />
    <box
      position="absolute"
      left={Math.floor((dims.width - width) / 2)}
      top={Math.max(0, Math.floor((dims.height - height - 2) / 3))}
      width={width}
      height={Math.min(dims.height, height + 2)}
      zIndex={100}
      backgroundColor={t.raised}
      flexDirection={compact ? "column" : "row"}
      paddingTop={3}
      paddingLeft={1}
      paddingRight={1}
      paddingBottom={2}
    >
      <box position="absolute" left={3} top={1}><text fg={t.text} attributes={TextAttributes.BOLD}>{"Settings"}</text></box>
      <box position="absolute" right={3} bottom={0}><text fg={t.subtle}>{TOUCH ? "" : col === "nav" ? "↑↓ section · ⏎ open · esc close" : "↑↓ move · ←→/⏎ change · esc back"}</text></box>
      {TOUCH ? <box position="absolute" right={0} top={0} width={7} height={3} alignItems="center" justifyContent="center" onMouseDown={() => ui.actions.closeModal()}><text fg={t.subtle}>{"✕"}</text></box> : null}
      <box width={compact ? "100%" : navW} flexDirection={compact ? "row" : "column"} flexWrap={compact ? "wrap" : "no-wrap"} columnGap={compact ? 1 : 0} marginBottom={compact ? 1 : 0} flexShrink={0} paddingLeft={1}>
        {SECTIONS.map((sec) => {
          const on = sec === section;
          return (
            <box key={sec} height={TOUCH ? 2 : 1} onMouseDown={() => setNav({ section: sec, col: "rows", row: 0 })} backgroundColor={on ? (col === "nav" ? t.element : t.raised) : undefined}>
              <text selectable={false} fg={on ? t.text : t.muted} attributes={on ? TextAttributes.BOLD : TextAttributes.NONE}>{`${on ? "▌" : " "} ${TITLES[sec]}`}</text>
            </box>
          );
        })}
      </box>
      <box flexGrow={1} flexDirection="column" paddingLeft={2} paddingRight={1} onMouseScroll={(e) => {
        const by = e.scroll?.direction === "up" ? -1 : e.scroll?.direction === "down" ? 1 : 0;
        if (by) setNav({ col: "rows", row: Math.max(0, Math.min(nav.current.rows[nav.current.section].length - 1, nav.current.row + by)) });
      }}>
        {list.slice(start, start + view).map((r, i) => {
          const on = col === "rows" && start + i === cur;
          const isBool = r.value === "on" || r.value === "off";
          // Fixed columns: a long value can no longer squeeze the hint to nothing,
          // and each cell truncates only when its own column is full.
          const valueW = cols.value;
          const hintW = cols.hint;
          const changer = !!r.change && !isBool && !!r.value;
          const valueText = isBool ? (r.value === "on" ? "● on" : "○ off") : truncate(r.value, Math.max(3, valueW - (changer ? 3 : 0)));
          const pad = Math.max(0, valueW - [...valueText].length - (changer ? 3 : 0));
          return (
            <box key={r.id} ref={(el) => void (boxes.current[r.id] = el)} height={lines} flexShrink={0} flexDirection="column" onMouseDown={(e) => {
              setNav({ col: "rows", row: start + i });
              r.change?.(changer && onBack(r.id, e.x, e.y) ? -1 : 1, 1);
            }} backgroundColor={on ? t.element : undefined}>
              <text wrapMode="none" selectable={false}>
                <span fg={on ? t.accent : t.subtle}>{on ? "▌" : " "}</span>
                <span fg={on ? t.text : t.muted}>{compact ? truncate(r.label, width - 6) : padEnd(truncate(r.label, cols.label - 1), cols.label)}</span>
                {compact ? "\n  " : null}
                {changer ? <span fg={on ? t.accent : t.subtle}>{"‹ "}</span> : null}
                <span fg={isBool ? (r.value === "on" ? t.success : t.subtle) : t.text} attributes={TextAttributes.BOLD}>
                  {valueText}
                </span>
                {changer ? <span fg={on ? t.accent : t.subtle}>{" ›"}</span> : null}
                {" ".repeat(pad)}
                {r.hint && hintW > 4 && (!compact || r.warn) ? <span fg={r.warn ? t.warning : t.subtle}>{` ${truncate(r.hint, hintW)}`}</span> : null}
              </text>
            </box>
          );
        })}
        {section === "appearance" && (!compact || dims.height > 44) ? <ThemePreview /> : null}
      </box>
    </box>
    </>
  );
}

/** A tiny sample of the current theme under the appearance rows. */
function ThemePreview() {
  const t = useTheme();
  return (
    <box marginTop={1} flexDirection="column" backgroundColor={t.bg} paddingLeft={1} paddingTop={1} paddingBottom={1}>
      <text wrapMode="none">
        <span fg={t.accent}>{"┃ "}</span>
        <span fg={t.text}>{"Fix the flaky test"}</span>
      </text>
      <text wrapMode="none">
        <span fg={t.subtle}>{"  │ $ bun test   "}</span>
        <span fg={t.success}>{"✓ 58 pass  "}</span>
        <span fg={t.error}>{"✗ 0 fail  "}</span>
        <span fg={t.warning}>{"⚠ 1 waiting"}</span>
      </text>
      <text wrapMode="none">
        <span fg={t.text}>{"  Done — "}</span>
        <span fg={t.info}>{"1 file"}</span>
        <span fg={t.text}>{" changed."}</span>
      </text>
    </box>
  );
}
