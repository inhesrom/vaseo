// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import type { ScrollBoxRenderable } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { activeCommands, commandContext, viewShouldIgnore } from "../../keyboard/dispatch";
import { commandKey } from "../../keyboard/hints";
import { TOUCH } from "../../util/touch";
import { useCallback, useEffect, useRef, useState } from "react";
import { useApp, useSession, useSettings } from "../../stores/context";
import { Skeleton, WorkingLine } from "../motion/Motion";
import { timelineKey } from "../../stores/session";
import { tabsKey } from "../../stores/ui";
import { useSyntaxStyle } from "../../theme/syntax";
import { useTheme } from "../../theme/theme";
import { useLeafIsFocused } from "../workspace/leaf-context";
import { matchingLines } from "../workspace/find-line";
import { scrollKeys } from "../workspace/scroll-keys";
import { cursorLine, lastLine, moveCursorTo } from "../../keyboard/cursor";
import { focusedMotions, useMotions, type Motions } from "../../keyboard/motions";
import { GUTTER, TimelineItem } from "./TimelineItem";
import { buildBlocks, sinceClear, summarize, type Block } from "./blocks";
import type { TimelineEntry } from "../../paseo/timeline";

/** Subscribes to an agent's timeline while mounted (ref-counted in the runtime). */
function useTimeline(hostId: string, agentId: string) {
  const { runtimes } = useApp();
  useEffect(() => runtimes.get(hostId)?.openTimeline(agentId), [hostId, agentId]);
  return useSession((s) => s.timelines[timelineKey(hostId, agentId)]);
}

/** What the agent is doing right now, from its latest activity. */
function workingLabel(entries: TimelineEntry[]): string {
  const last = entries[entries.length - 1]?.item;
  if (last?.type === "reasoning") return "Thinking…";
  if (last?.type === "tool_call" && last.status === "running") return "Running tools…";
  if (last?.type === "assistant_message") return "Writing…";
  return "Working…";
}

const blockId = (key: string) => `block-${key}`;

/** The words in a block, for searching. */
function blockText(b: Block): string {
  const of = (e: TimelineEntry) => {
    const it = e.item as { text?: string; message?: string; name?: string; detail?: unknown };
    return [it.text, it.message, it.name, it.detail ? JSON.stringify(it.detail).slice(0, 4000) : ""].filter(Boolean).join(" ");
  };
  return (b.kind === "activity" ? b.shown.map(of).join(" ") : of(b.entry)).replace(/\n/g, " ");
}

/** Thin vertical guide on the left of an activity group. */
const GUIDE = {
  topLeft: "", bottomLeft: "", topRight: "", bottomRight: "", horizontal: " ",
  vertical: "│", topT: "", bottomT: "", leftT: "", rightT: "", cross: "",
};

export function AgentView({ hostId, workspaceId, agentId, width, height }: {
  hostId: string;
  workspaceId: string;
  agentId: string;
  width: number;
  height: number;
}) {
  const t = useTheme();
  const { ui, store, runtimes } = useApp();
  const timeline = useTimeline(hostId, agentId);
  const agent = useSession((s) => s.hosts[hostId]?.agents[agentId]);
  const syntaxStyle = useSyntaxStyle();
  const scrollRef = useRef<ScrollBoxRenderable>(null);
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  /** `e`: open every activity group. Per-group clicks are stored in groupToggles. */
  const expandDefault = useSettings((x) => x.settings.expandActivity);
  const thoughtsDefault = useSettings((x) => x.settings.showThoughts);
  const clearScreen = useSettings((x) => x.settings.clearScreen);
  const [expandAll, setExpandAll] = useState(expandDefault);
  const [groupToggles, setGroupToggles] = useState<Record<string, boolean>>({});
  const [showThoughts, setShowThoughts] = useState(thoughtsDefault);
  useEffect(() => setExpandAll(expandDefault), [expandDefault]);
  useEffect(() => setShowThoughts(thoughtsDefault), [thoughtsDefault]);

  useEffect(() => {
    setOverrides({});
    setGroupToggles({});
  }, [agentId]);

  /** /clear is hiding what came before it, so there is nothing older to show. */
  const cleared = useRef(false);
  const mine = useLeafIsFocused();
  const isActive = () => {
    const u = ui.getState();
    return u.focus === "main" && !u.pickerOpen && mine() && u.tabs[tabsKey(hostId, workspaceId)]?.active === agentId && store.getState().activeHostId === hostId;
  };

  useKeyboard((k) => {
    if (viewShouldIgnore(k)) return;
    if (!isActive()) return;
    const sb = scrollRef.current;
    if (!sb) return;
    // At the top already: page in older history.
    if (k.name === "home" && sb.scrollTop <= 0 && !cleared.current) void runtimes.get(hostId)?.loadOlder(agentId);
    if (scrollKeys(k, focusedMotions(ui.getState()), height)) return;
    if (k.name === "e") {
      setGroupToggles({});
      return setExpandAll((v) => !v);
    }
    if (k.name === "r") return setShowThoughts((v) => !v);
  });

  const cwd = agent?.cwd;
  const loadImage = useCallback((source: string) => runtimes.get(hostId)!.imageBytes(source, cwd), [runtimes, hostId, cwd]);

  // Blocks as last drawn, for moving between messages and searching.
  const drawn = useRef<Block[]>([]);
  const found = useRef(-1);
  /** The first line of a block's text; your own messages have an empty line above it. */
  const lineOf = (b: Block) => {
    const sb = scrollRef.current;
    const at = sb?.content.findDescendantById(blockId(b.key));
    return sb && at ? [at.y - sb.content.y + (b.kind === "user" ? 1 : 0)] : [];
  };
  const view: Motions = {
    box: () => scrollRef.current,
    doc: agentId,
    tail: true,
    foot: 1,
    gutter: GUTTER,
    message: (d) => {
      const line = cursorLine(view);
      if (line === null) return;
      const yours = drawn.current.filter((b) => b.kind === "user").flatMap(lineOf);
      const at = d > 0 ? yours.findIndex((x) => x > line) : yours.findLastIndex((x) => x < line);
      if (at < 0) return moveCursorTo(view, d > 0 ? lastLine(view) : 0);
      const to = yours[Math.max(0, Math.min(yours.length - 1, at + d - Math.sign(d)))]!;
      moveCursorTo(view, to, to - 2);
    },
    find: (q, d) => {
      const hits = matchingLines(drawn.current.map(blockText), q);
      if (!hits.length) return null;
      let i = d > 0 ? hits.findIndex((h) => h > found.current) : hits.findLastIndex((h) => h < found.current);
      if (i < 0) i = d > 0 ? 0 : hits.length - 1;
      found.current = hits[i]!;
      for (const line of lineOf(drawn.current[hits[i]!]!)) moveCursorTo(view, line, line - 1);
      return `${i + 1}/${hits.length}`;
    },
  };
  useMotions(view);

  if (!timeline || timeline.loading) {
    // Skeleton in the conversation's own shape: a message block, activity, then an answer.
    return (
      <box flexGrow={1} flexDirection="column" paddingTop={1}>
        <box paddingLeft={1} marginBottom={1}>
          <WorkingLine label="Loading conversation…" />
        </box>
        <Skeleton rows={2} width={Math.max(10, width - 6)} widths={[0.7, 0.45]} indent={2} />
        <box height={1} />
        <Skeleton rows={3} width={Math.max(10, width - 6)} widths={[0.35, 0.5, 0.3]} indent={5} />
        <box height={1} />
        <Skeleton rows={4} width={Math.max(10, width - 6)} widths={[0.9, 0.82, 0.88, 0.5]} indent={3} />
      </box>
    );
  }

  const innerWidth = Math.max(10, width - 2);
  // The daemon's activeTurn is authoritative: an agent can report "running" while its
  // turn already closed (background work), and that left a spinner on a finished reply.
  const running = agent ? (agent.activeTurn !== undefined ? !!agent.activeTurn : agent.status === "running" || timeline.turn === "running") : timeline.turn === "running";
  const turnStartedAt = agent?.activeTurn?.startedAt ? Date.parse(agent.activeTurn.startedAt) : undefined;
  const error = timeline.lastError ?? agent?.lastError ?? null;
  const entries = clearScreen ? sinceClear(timeline.entries) : timeline.entries;
  cleared.current = entries !== timeline.entries;
  const blocks = buildBlocks(entries, { running, expandAll, toggled: groupToggles });
  drawn.current = blocks;
  // Activity sits one level deeper than the answer: GUTTER + "│ " guide.
  const activityWidth = Math.max(10, innerWidth - GUTTER - 2);
  const lastAnswerKey = [...blocks].reverse().find((b) => b.kind === "answer")?.key;

  const renderEntry = (entry: TimelineEntry, width: number, streaming = false) => {
    const expanded = overrides[entry.key] ?? false;
    return (
      <TimelineItem
        key={entry.key}
        entry={entry}
        width={width}
        expanded={expanded}
        showThoughts={showThoughts}
        syntaxStyle={syntaxStyle}
        cwd={agent?.cwd ?? null}
        streaming={streaming}
        loadImage={loadImage}
        onToggle={() => setOverrides((o) => ({ ...o, [entry.key]: !expanded }))}
      />
    );
  };

  const cancelCommand = activeCommands().find((c) => c.id === "agent.cancel");
  const stopKey = cancelCommand && !TOUCH ? commandKey(cancelCommand, true) : "";
  /** Stops this pane's agent, whichever pane has the focus. */
  const stop = async () => {
    try {
      await runtimes.get(hostId)!.cancel(agentId);
      ui.actions.toast("Stopped");
    } catch (err) {
      ui.actions.toast(`Not stopped: ${err instanceof Error ? err.message : String(err)}`, "error", 6000);
    }
  };

  const toggleGroup = (b: Extract<Block, { kind: "activity" }>) =>
    setGroupToggles((g) => ({ ...g, [b.key]: !(g[b.key] ?? (b.collapsed || b.hidden > 0 ? false : true)) }));

  return (
    <scrollbox
      ref={scrollRef}
      flexGrow={1}
      stickyScroll
      stickyStart="bottom"
      viewportCulling
      scrollY
      contentOptions={{ flexDirection: "column", paddingRight: 1 }}
    >
      {timeline.hasOlder && !cleared.current ? (
        <box flexShrink={0} paddingLeft={GUTTER} marginBottom={1}>
          <text fg={t.subtle}>{timeline.loadingOlder ? "Loading earlier messages…" : "Earlier messages · g at the top to load"}</text>
        </box>
      ) : null}
      {blocks.length === 0 ? (
        <box flexShrink={0} paddingLeft={GUTTER}>
          <text fg={t.subtle}>{cleared.current ? "Conversation cleared" : "No messages yet"}</text>
        </box>
      ) : null}
      {blocks.map((b, i) => (
        <box key={b.key} id={blockId(b.key)} flexShrink={0} marginTop={i === 0 ? 0 : 1} flexDirection="column" onMouseDown={(e) => {
          if (e.button !== 2 || b.kind === "activity") return;
          e.stopPropagation();
          const text = (b.entry.item as { text?: string }).text?.trim();
          if (!text) return;
          if (TOUCH) ui.actions.openModal({ kind: "text", text });
          else commandContext()?.copy?.(text);
        }}>
          {b.kind !== "activity" ? (
            renderEntry(b.entry, innerWidth, running && b.key === lastAnswerKey && i === blocks.length - 1)
          ) : (
            <box paddingLeft={GUTTER} flexShrink={0}>
              <box border={["left"]} customBorderChars={GUIDE} borderColor={t.element} paddingLeft={1} flexDirection="column" flexShrink={0}>
                {b.collapsed ? (
                  <box height={1} onMouseDown={() => toggleGroup(b)}>
                    <text wrapMode="none">
                      <span fg={t.subtle}>{"▸ "}</span>
                      <span fg={t.subtle}>{summarize(b.counts)}</span>
                      {b.counts.failed ? <span fg={t.error}>{` · ${b.counts.failed} failed`}</span> : null}
                    </text>
                  </box>
                ) : (
                  <>
                    {b.hidden > 0 ? (
                      <box height={1} onMouseDown={() => toggleGroup(b)}>
                        <text fg={t.subtle} wrapMode="none">{`⋯ ${b.hidden} earlier step${b.hidden === 1 ? "" : "s"}`}</text>
                      </box>
                    ) : null}
                    {b.shown.map((entry) => renderEntry(entry, activityWidth))}
                  </>
                )}
              </box>
            </box>
          )}
        </box>
      ))}
      {running ? (
        <box flexShrink={0} paddingLeft={GUTTER} marginTop={1} flexDirection="row">
          <WorkingLine label={workingLabel(entries)} since={turnStartedAt} />
          <box id="agent-stop" height={1} flexShrink={0} marginLeft={2} onMouseDown={(e) => {
            if (e.button === 0) void stop();
          }}>
            <text fg={t.error} wrapMode="none" selectable={false}>{`■ stop${stopKey ? ` ${stopKey}` : ""}`}</text>
          </box>
        </box>
      ) : null}
      {error && !running ? (
        <box flexShrink={0} paddingLeft={GUTTER} marginTop={1}>
          <text fg={t.error} wrapMode="word">{String(error).split("\n")[0]}</text>
        </box>
      ) : null}
      <box height={1} flexShrink={0} />
    </scrollbox>
  );
}
