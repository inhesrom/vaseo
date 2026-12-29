import type { PaseoAgent } from "@getpaseo/client";
import { useEffect, useMemo, useState } from "react";
import { useApp, useSession, useUi } from "../../stores/context";
import { changesKey, type HostState } from "../../stores/session";
import { useTheme } from "../../theme/theme";
import { TOUCH } from "../../util/touch";
import { AgentView } from "../agent/AgentView";
import { Composer } from "../agent/Composer";
import { composerHeight, maxComposerLines } from "../agent/composer-size";
import { PENDING_BAR_ROWS, PendingBar, summarizePending } from "../agent/PendingBar";
import { DiffView } from "../changes/DiffView";
import { ErrorBoundary } from "../ErrorBoundary";
import { FileView } from "../explorer/FileView";
import { runCommand } from "../../keyboard/dispatch";
import { useActions } from "../use-actions";
import { closeTab } from "./close-tab";
import { AgentPicker } from "./AgentPicker";
import { parseTab, updateLeaf, type Leaf } from "./layout-model";
import { LeafContext } from "./leaf-context";
import { PrView } from "./PrView";
import { TabBar } from "./TabBar";
import { moveTab } from "./tabs-model";
import { TerminalPane } from "./TerminalPane";

const always = () => true;
/** What the new tab page offers. The first ones have a key of their own there. */
const NEW_TAB = [
  { id: "agent.new", title: "New agent" },
  { id: "newtab.terminal", title: "New terminal", when: always },
  { id: "newtab.file", title: "Find a file", when: always },
  { id: "agent.import", title: "Import session" },
  { id: "search.grep", title: "Search inside files" },
  { id: "pr.open", title: "Pull request" },
  { id: "tabs.reopen", title: "Show closed tabs again" },
];

/** One split: its tabs, and what the open one shows. */
export function LeafPane(props: {
  layoutKey: string;
  leaf: Leaf;
  /** Tabs to list when they come from every split (narrow screens). */
  strip?: string[];
  host: HostState;
  workspaceId: string;
  agents: PaseoAgent[];
  width: number;
  height: number;
  focused: boolean;
  /** More than one split is on screen, so the focused one has to stand out. */
  divided: boolean;
  pickerCursor: number;
}) {
  const t = useTheme();
  const app = useApp();
  const { ui } = app;
  const { layoutKey, leaf, host, workspaceId, width, height, focused } = props;
  const area = useUi((s) => s.focus);
  const pickerOpen = useUi((s) => s.pickerOpen);
  const actions = useActions(NEW_TAB);
  const { tabs, active } = leaf.tabs;
  const picking = (focused && pickerOpen) || tabs.length === 0;
  const tab = active && !picking ? parseTab(active) : null;
  const hostId = host.config.id;
  const agent = tab?.kind === "agent" ? host.agents[tab.ref] : undefined;
  const bg = focused || !props.divided ? t.bg : t.dim;

  const inner = Math.max(8, width - 2);
  const tabRows = TOUCH ? 2 : 1;
  const gap = TOUCH || height < 12 ? 0 : 1;
  const content = Math.max(1, height - tabRows - gap);
  const maxLines = maxComposerLines(content);
  const [composerRows, setComposerRows] = useState(composerHeight(1, maxLines));
  const pendingRows = summarizePending(agent) ? PENDING_BAR_ROWS : 0;
  const context = useMemo(() => ({ key: layoutKey, leafId: leaf.id }), [layoutKey, leaf.id]);

  // Leaving a terminal's tab also leaves Terminal mode.
  useEffect(() => {
    if (focused && ui.getState().focus === "terminal" && tab?.kind !== "terminal") ui.actions.setFocus("main");
  }, [focused, tab?.kind]);

  const focusHere = () => {
    if (!focused) ui.actions.updateLayout((l) => ({ ...l, focus: leaf.id }), layoutKey);
  };
  const show = (id: string) => {
    focusHere();
    ui.actions.showTab(layoutKey, id);
    if (["sidebar", "panel", "btw", "btwNormal", "composer", "terminal"].includes(ui.getState().focus)) ui.actions.setFocus("main");
  };

  return (
    <LeafContext.Provider value={context}>
      <box width={width} height={height} flexShrink={0} flexDirection="column" backgroundColor={bg} overflow="hidden"
        onMouseDown={() => {
          // Children (composer, terminal) have already taken the focus if the click was theirs.
          const other = !focused && ui.getState().layouts[layoutKey]?.focus !== leaf.id;
          focusHere();
          if (other || ["sidebar", "panel", "btw", "btwNormal"].includes(ui.getState().focus)) ui.actions.setFocus("main");
        }}>
        <TabBar
          tabs={props.strip ?? tabs}
          active={active}
          agents={host.agents}
          terminals={host.terminals}
          prNumber={useSessionPr(hostId, workspaceId)}
          width={width}
          height={tabRows}
          background={bg}
          focused={focused && !["sidebar", "panel", "btw", "btwNormal"].includes(area)}
          pickerOpen={picking}
          onSelect={show}
          onClose={(id) => closeTab(app, hostId, workspaceId, id, leaf.id)}
          onRename={(tab) => ui.actions.openModal({ kind: "renameTab", hostId, tab })}
          // One strip for several splits has no order of its own to change.
          onMove={props.strip ? undefined : (id, to) => ui.actions.updateLayout((l) => updateLeaf(l, leaf.id, (s) => moveTab(s, id, to)), layoutKey)}
          onNew={() => {
            focusHere();
            ui.actions.setFocus("main");
            ui.actions.setPickerOpen(true);
          }}
        />
        {gap ? <box height={gap} flexShrink={0} /> : null}
        <box height={content} flexShrink={0} flexDirection="column" paddingLeft={1} paddingRight={1} overflow="hidden">
          <ErrorBoundary label="Tab" resetKey={`${active}:${picking}`}>
            {picking ? (
              <AgentPicker agents={props.agents} terminals={Object.values(host.terminals).filter((x) => x.workspaceId === workspaceId && !x.isScript)}
                cursor={focused ? props.pickerCursor : -1} width={inner} height={content} onOpen={show}
                actions={actions} live={focused && area === "main"}
                onAction={(id) => {
                  focusHere();
                  ui.actions.setFocus("main");
                  runCommand(id);
                }} />
            ) : tab?.kind === "terminal" ? (
              <TerminalPane key={active} hostId={hostId} terminalId={tab.ref} width={inner} height={content} background={bg} />
            ) : tab?.kind === "diff" ? (
              <DiffView hostId={hostId} workspaceId={workspaceId} path={tab.ref} width={inner} height={content} />
            ) : tab?.kind === "file" ? (
              <FileView hostId={hostId} workspaceId={workspaceId} path={tab.ref} width={inner} height={content} />
            ) : tab?.kind === "pr" ? (
              <PrView hostId={hostId} workspaceId={workspaceId} width={inner} height={content} />
            ) : agent && active ? (
              <>
                <AgentView hostId={hostId} workspaceId={workspaceId} agentId={active} width={inner + 1} height={Math.max(1, content - composerRows - pendingRows)} />
                <PendingBar agent={agent} width={inner} />
                <Composer key={active} hostId={hostId} agentId={active} width={inner} maxLines={maxLines} onHeight={setComposerRows} />
              </>
            ) : null}
          </ErrorBoundary>
        </box>
      </box>
    </LeafContext.Provider>
  );
}

const useSessionPr = (hostId: string, workspaceId: string) => useSession((s) => s.changes[changesKey(hostId, workspaceId)]?.pr?.number);
