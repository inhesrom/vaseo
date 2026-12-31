// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { useTerminalDimensions } from "@opentui/react";
import { useEffect, useRef, useState } from "react";
import { cleanArchive } from "../archive-cleanup";
import { deleteAgentTree } from "../paseo/delete-agent-tree";
import { useApp, useSession, useSettings, useUi } from "../stores/context";
import { tabsKey, type Modal } from "../stores/ui";
import { useTheme } from "../theme/theme";
import { ErrorBoundary } from "./ErrorBoundary";
import { UsageModal } from "./modals/UsageModal";
import { ExplorerPanel, PANEL_MIN_TERM_WIDTH, panelWidth } from "./explorer/ExplorerPanel";
import { OpenInModal } from "./modals/OpenInModal";
import { RenameTabModal, RenameWorkspaceModal } from "./modals/RenameModals";
import { ArchiveWorkspaceModal } from "./modals/ArchiveWorkspaceModal";
import { GroupByModal } from "./modals/GroupByModal";
import { AddHostModal, EditHostModal, HostsModal } from "./modals/HostsModals";
import { NewAgentModal } from "./modals/NewAgentModal";
import { ImportSessionModal } from "./import-session/ImportSessionModal";
import { JumpModal } from "./modals/JumpModal";
import { LocalSetupModal } from "./local-setup/LocalSetupModal";
import { NewWorkspaceModal } from "./new-workspace/NewWorkspaceModal";
import { IS_WEB } from "#platform";
import { PasswordModal } from "./modals/PasswordModal";
import { PromptModal } from "./modals/PromptModal";
import { KeyPopup } from "./KeyPopup";
import { VisualLayer } from "./VisualLayer";
import { PermissionsModal } from "./modals/PermissionsModal";
import { KeysModal } from "./modals/KeysModal";
import { SettingsModal } from "./modals/SettingsModal";
import { ConfirmModal, HelpModal, ModeModal, ModelModal, PaletteModal, AgentsModal, ThinkingModal } from "./modals/simple";
import { SidebarMenu } from "./sidebar/ContextMenu";
import { Rail, RAIL_COLS } from "./sidebar/Rail";
import { Sidebar, sidebarWidth } from "./sidebar/Sidebar";
import { HintBar, HINT_MIN_ROWS } from "./HintBar";
import { StatusBar } from "./StatusBar";
import { Toaster } from "./Toaster";
import { useSelectedWorkspace } from "./workspace/use-workspace";
import { archiveAgent, startFresh } from "./workspace/close-tab";
import { closeTab } from "./workspace/tabs-model";
import { WorkspacePane } from "./workspace/WorkspacePane";
import { BtwPane } from "./btw/BtwPane";
import { COMPACT_COLS, TOUCH } from "../util/touch";

const SIDEBAR_SIZES = { narrow: 28, normal: 38, wide: 48 } as const;
const MAIN_MIN = 20;
const clampWidth = (width: number, min: number, max: number) => Math.min(Math.max(width, min), max);

/** On touch screens the whole gutter is the button: a single column is too thin for a finger. */
const GUTTER_COLS = 3;
function CollapseGutter({ height }: { height: number }) {
  const t = useTheme();
  const { ui } = useApp();
  return (
    <box id="sidebar-collapse" width={GUTTER_COLS} height={height} flexShrink={0} alignItems="center" justifyContent="center" backgroundColor={t.panel}
      onMouseDown={() => ui.actions.toggleSidebar()}>
      <box width={GUTTER_COLS} height={5} alignItems="center" justifyContent="center" backgroundColor={t.element}>
        <text fg={t.accent}>{"‹"}</text>
      </box>
    </box>
  );
}

/** The closed panel leaves one column with an arrow that opens it. */
function PanelEdge({ arrow }: { arrow: string }) {
  const t = useTheme();
  const { ui } = useApp();
  return (
    <box id="panel-open" width={1} height="100%" flexShrink={0} justifyContent="center" backgroundColor={t.panel}
      onMouseDown={(event) => {
        if (event.button !== 0 || ui.getState().modal) return;
        event.stopPropagation();
        ui.actions.togglePanel();
      }}>
      <box width={1} height={3} justifyContent="center" backgroundColor={t.element}>
        <text fg={t.accent}>{arrow}</text>
      </box>
    </box>
  );
}

function Divider({ name, width, min, max, grow, onResize, onCollapse }: {
  name: string; width: number; min: number; max: number; grow: 1 | -1; onResize: (width: number) => void; onCollapse?: () => void;
}) {
  const t = useTheme();
  const { ui } = useApp();
  const start = useRef<{ x: number; width: number; min: number; max: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const finish = () => {
    start.current = null;
    setDragging(false);
  };
  return <box id={`resize-${name}`} width={1} height="100%" flexShrink={0} justifyContent="center"
    backgroundColor={dragging ? t.accent : t.panel}
    onMouseDown={(event) => {
      if (event.button !== 0 || ui.getState().modal) return;
      event.stopPropagation();
      start.current = { x: event.x, width, min, max };
    }}
    onMouseDrag={(event) => {
      const drag = start.current;
      if (!drag || ui.getState().modal) return;
      setDragging(true);
      onResize(clampWidth(drag.width + grow * (event.x - drag.x), drag.min, drag.max));
    }}
    onMouseUp={finish}
    onMouseDragEnd={finish}>
    {onCollapse ? (
      <box id={`collapse-${name}`} width={1} height={3} justifyContent="center" backgroundColor={t.element}
        onMouseDown={(event) => {
          if (event.button !== 0 || ui.getState().modal) return;
          event.stopPropagation();
          onCollapse();
        }}>
        <text fg={t.accent}>{grow === 1 ? "‹" : "›"}</text>
      </box>
    ) : null}
  </box>;
}

export function App() {
  const { ui } = useApp();
  const t = useTheme();
  const { width, height } = useTerminalDimensions();
  const sidebarVisible = useUi((s) => s.sidebarVisible);
  const panelOpen = useUi((s) => s.panelOpen);
  const btwOpen = useUi((s) => s.btwOpen);
  const size = useSettings((s) => s.settings.sidebar);
  const panelSide = useSettings((s) => s.settings.panelSide);
  const { hostId, workspaceId } = useSelectedWorkspace();
  const btwAgentId = useUi((s) => {
    const key = hostId && workspaceId ? tabsKey(hostId, workspaceId) : null;
    return key ? (s.tabs[key]?.active ?? null) : null;
  });
  const [sidebarWidthOverride, setSidebarWidth] = useState<number>();
  const [explorerWidthOverride, setExplorerWidth] = useState<number>();

  usePermissionToasts();
  usePasswordPrompt();

  const keyHints = useSettings((s) => s.settings.keyHints) && !TOUCH && height >= HINT_MIN_ROWS;
  const bodyHeight = Math.max(3, height - (TOUCH ? 0 : 1) - Number(keyHints));
  const explorerMin = panelWidth(PANEL_MIN_TERM_WIDTH);
  // Collapsed, the sidebar leaves a strip of status marks where there is room for it.
  const railCols = !TOUCH && !sidebarVisible && width >= COMPACT_COLS ? RAIL_COLS : 0;
  const layoutChat = (available: number) => {
    const sbWidth = Math.min(SIDEBAR_SIZES[size], sidebarWidth(available) + (SIDEBAR_SIZES[size] - 38));
    const narrowSidebar = Math.max(22, sidebarWidth(available) + SIDEBAR_SIZES.narrow - SIDEBAR_SIZES.normal);
    const showSidebar = sidebarVisible && available >= MAIN_MIN + narrowSidebar + 1;
    const showPanel = panelOpen && !!hostId && !!workspaceId && available >= PANEL_MIN_TERM_WIDTH;
    const leftBudget = available - MAIN_MIN - Number(showSidebar) - Number(showPanel);
    const sidebarCols = showSidebar ? clampWidth(sidebarWidthOverride ?? sbWidth, narrowSidebar, leftBudget - (showPanel ? explorerMin : 0)) : 0;
    const panelCols = showPanel ? clampWidth(explorerWidthOverride ?? panelWidth(available), explorerMin, leftBudget - sidebarCols) : 0;
    const mainCols = available - sidebarCols - panelCols - Number(showSidebar) - Number(showPanel);
    return { narrowSidebar, showSidebar, showPanel, leftBudget, sidebarCols, panelCols, mainCols };
  };
  // The side chat sits left of the conversation, like the panel but on the chat's own side.
  const btwFits = !TOUCH && !!hostId && !!btwAgentId && width >= 90;
  useEffect(() => {
    ui.actions.setBtwFits(btwFits);
  }, [btwFits]);
  const btwCols = btwOpen && btwFits
    ? clampWidth(Math.floor(width * 0.36), 32, 56)
    : 0;
  const beside = width - railCols - (btwCols ? btwCols + 1 : 0);
  const panelFits = !!hostId && !!workspaceId && beside >= PANEL_MIN_TERM_WIDTH;
  useEffect(() => {
    if (!TOUCH) ui.actions.setPanelFits(panelFits);
  }, [panelFits]);
  const edge = panelFits && !panelOpen ? <PanelEdge arrow={panelSide === "left" ? "›" : "‹"} /> : null;
  const { narrowSidebar, showSidebar, showPanel, leftBudget, sidebarCols, panelCols, mainCols } = layoutChat(beside - Number(!!edge));
  const panelDivider = showPanel ? (
    <Divider name="explorer" width={panelCols} min={explorerMin} max={leftBudget - sidebarCols}
      grow={panelSide === "left" ? 1 : -1} onResize={setExplorerWidth} onCollapse={() => ui.actions.togglePanel()} />
  ) : edge;
  const panel = showPanel && hostId && workspaceId ? (
    <ErrorBoundary label="Panel">
      <ExplorerPanel hostId={hostId} workspaceId={workspaceId} width={panelCols} height={bodyHeight} />
    </ErrorBoundary>
  ) : null;
  if (TOUCH) {
    const compact = width < COMPACT_COLS;
    const side = compact ? 0 : Math.max(28, Math.floor(width * 0.34));
    const rest = width - (compact ? 0 : sidebarVisible ? side + GUTTER_COLS : RAIL_COLS);
    const list = <Sidebar height={bodyHeight} width={compact ? width : side} />;
    const explorer = hostId && workspaceId ? <ExplorerPanel hostId={hostId} workspaceId={workspaceId} width={compact ? width : side} height={bodyHeight} /> : null;
    const detail = <WorkspacePane width={rest} height={bodyHeight} />;
    return (
      <box flexDirection="column" width={width} height={height} backgroundColor={t.bg}>
        <ErrorBoundary label="Main pane" resetKey={`${hostId}:${workspaceId}`}>
          <box flexDirection="row" height={bodyHeight}>
            {compact
              ? panelOpen && explorer ? explorer : sidebarVisible ? list : detail
              : sidebarVisible
                ? <>{panelOpen && explorer ? explorer : list}<CollapseGutter height={bodyHeight} />{detail}</>
                : <><Rail height={bodyHeight} />{detail}</>}
          </box>
        </ErrorBoundary>
        <Dialogs />
        <Toaster />
      </box>
    );
  }
  return (
    <box flexDirection="column" width={width} height={height} backgroundColor={t.bg}>
      <box flexDirection="row" height={bodyHeight}>
        <box flexDirection="row" width={width} flexShrink={0} overflow="hidden" onMouseDown={() => {
          if (ui.getState().focus === "terminal") ui.actions.setFocus("main");
        }}>
          {railCols ? <Rail height={bodyHeight} /> : null}
          {sidebarCols ? <Sidebar height={bodyHeight} width={sidebarCols} /> : null}
          {showSidebar ? <Divider name="sidebar" width={sidebarCols} min={narrowSidebar} max={leftBudget - panelCols} grow={1} onResize={setSidebarWidth} onCollapse={() => ui.actions.toggleSidebar()} /> : null}
          {panelSide === "left" ? panel : null}
          {panelSide === "left" ? panelDivider : null}
          {btwCols > 0 ? (
            <>
              <ErrorBoundary label="Side chat" resetKey={`${hostId}:${btwAgentId}`}>
                <BtwPane width={btwCols} height={bodyHeight} />
              </ErrorBoundary>
              <Divider name="btw" width={btwCols} min={32} max={Math.max(32, width - 24)} grow={1} onResize={() => {}} />
            </>
          ) : null}
          <ErrorBoundary label="Main pane">
            <WorkspacePane width={Math.max(1, mainCols)} height={bodyHeight} />
          </ErrorBoundary>
          {panelSide === "right" ? panelDivider : null}
          {panelSide === "right" ? panel : null}
        </box>
      </box>
      {keyHints ? <HintBar /> : null}
      <StatusBar />
      <VisualLayer />
      <KeyPopup />
      <Dialogs />
      <Toaster />
    </box>
  );
}

/** The open dialog. One that fails closes and says so, instead of blocking the next one. */
function Dialogs() {
  const { ui } = useApp();
  const kind = useUi((s) => s.modal?.kind);
  return (
    <ErrorBoundary label="Dialog" resetKey={kind ?? "none"} onError={(e) => {
      ui.actions.closeModal();
      ui.actions.toast(`That dialog failed: ${e.message}`, "error", 8000);
    }}>
      <ModalLayer />
    </ErrorBoundary>
  );
}

function ModalLayer() {
  const modal = useUi((s) => s.modal);
  const confirm = useConfirmAction();
  if (!modal) return null;
  switch (modal.kind) {
    case "palette":
      return <PaletteModal />;
    case "help":
      return <HelpModal />;
    case "newAgent":
      return <NewAgentModal target={modal.target} />;
    case "importSession":
      return <ImportSessionModal hostId={modal.hostId} newWorkspace={modal.newWorkspace} />;
    case "permissions":
      return <PermissionsModal />;
    case "hosts":
      return <HostsModal />;
    case "groupBy":
      return <GroupByModal />;
    case "addHost":
      return <AddHostModal />;
    case "editHost":
      return <EditHostModal hostId={modal.id} />;
    case "localSetup":
      return <LocalSetupModal hostId={modal.hostId} back={modal.back} />;
    case "archiveWorkspace":
      return <ArchiveWorkspaceModal />;
    case "removeProject":
      return <ArchiveWorkspaceModal projects />;
    case "settings":
      return <SettingsModal initialSection={modal.section} initialRow={modal.row} />;
    case "keys":
      return <KeysModal command={modal.command} />;
    case "renameWorkspace":
      return <RenameWorkspaceModal hostId={modal.hostId} workspaceId={modal.workspaceId} />;
    case "renameTab":
      return <RenameTabModal hostId={modal.hostId} tab={modal.tab} />;
    case "openIn":
      return <OpenInModal hostId={modal.hostId} workspaceId={modal.workspaceId} />;
    case "sidebarMenu":
      return <SidebarMenu hostId={modal.hostId} target={modal.target} x={modal.x} y={modal.y} />;
    case "mode":
      return <ModeModal />;
    case "jump":
      return <JumpModal only={modal.only} />;
    case "prompt":
      return <PromptModal prompt={modal.prompt} />;
    case "password":
      return <PasswordModal hostId={modal.hostId} refused={modal.refused} back={modal.back} />;
    case "text":
      return null; // the page shows it, as text you can select (src/web/copy-sheet.ts)
    case "newWorkspace":
      return <NewWorkspaceModal pick={modal.pick} quick={modal.quick} />;
    case "model":
      return <ModelModal />;
    case "thinking":
      return <ThinkingModal />;
    case "usage":
      return <UsageModal />;
    case "agents":
      return <AgentsModal />;
    case "subagents":
      return <AgentsModal subagents />;
    case "confirm":
      return <ConfirmModal title={modal.title} body={modal.body} confirmLabel={modal.confirmLabel} onConfirm={() => confirm(modal)} />;
  }
}

/** What a confirmed action does. */
function useConfirmAction() {
  const { ui, store, runtimes, settings } = useApp();
  const forgetWorkspace = (hostId: string, workspaceId: string) => {
    if (store.getState().activeHostId === hostId && ui.getState().selectedWorkspace[hostId] === workspaceId) {
      ui.actions.setFocus(ui.getState().sidebarVisible ? "sidebar" : "main");
    }
    ui.actions.forgetWorkspace(hostId, workspaceId);
  };
  return async (modal: Extract<Modal, { kind: "confirm" }>) => {
    try {
      if (modal.action === "agent.archive") {
        const { hostId, agentId } = modal.payload as { hostId: string; agentId: string };
        await archiveAgent({ ui, store, runtimes }, hostId, agentId);
      } else if (modal.action === "agent.clear") {
        const { hostId, agentId } = modal.payload as { hostId: string; agentId: string };
        await startFresh({ ui, store, runtimes }, hostId, agentId);
      } else if (modal.action === "archive.clean") {
        await cleanArchive({ ui, store, runtimes, settings }, modal.payload as string);
      } else if (modal.action === "agent.delete") {
        const agentId = modal.payload as string;
        const hostId = store.getState().activeHostId;
        if (!hostId) throw new Error("Host unavailable");
        await deleteAgentTree(store, runtimes, hostId, agentId, (target) => {
          if (target.workspaceId) ui.actions.updateTabs(tabsKey(target.hostId, target.workspaceId), (s) => closeTab(s, target.agentId));
        });
        ui.actions.toast("Agent deleted", "success");
      } else if (modal.action === "host.remove") {
        await runtimes.removeHost(modal.payload as string);
        ui.actions.toast("Host removed", "success");
      } else if (modal.action === "terminal.kill") {
        const { hostId, terminalId } = modal.payload as { hostId: string; terminalId: string };
        const runtime = runtimes.get(hostId);
        if (!runtime) throw new Error("Host unavailable");
        await runtime.killTerminal(terminalId);
      } else if (modal.action === "workspace.archive") {
        const { hostId, workspaceId, checked } = modal.payload as { hostId: string; workspaceId: string; checked?: boolean };
        const runtime = runtimes.get(hostId);
        if (!runtime) throw new Error("Host unavailable");
        const risk = checked ? null : await runtime.archiveRisk?.(workspaceId);
        if (risk) {
          ui.actions.openModal({ kind: "confirm", title: "Unsaved work here", body: `This worktree has ${risk}. vaseo never forces an archive, but Paseo may still remove the folder. Archive anyway?`, confirmLabel: "Archive anyway", action: "workspace.archive", payload: { hostId, workspaceId, checked: true } });
          return;
        }
        const { kept } = (await runtime.archiveWorkspace(workspaceId)) ?? {};
        forgetWorkspace(hostId, workspaceId);
        ui.actions.toast(kept ? `Archived. Its folder was kept: ${kept}` : "Workspace archived", "success", kept ? 10000 : undefined);
      } else if (modal.action === "project.remove") {
        const { hostId, projectId } = modal.payload as { hostId: string; projectId: string };
        const runtime = runtimes.get(hostId);
        if (!runtime) throw new Error("Host unavailable");
        for (const id of await runtime.removeProject(projectId)) forgetWorkspace(hostId, id);
        ui.actions.toast("Project removed", "success");
      } else if (modal.action === "workspace.pr") {
        const [hostId, workspaceId] = String(modal.payload).split(":");
        if (!hostId || !workspaceId) throw new Error("No workspace selected");
        const res = await runtimes.get(hostId)!.createPr(workspaceId);
        ui.actions.toast(res.number ? `Pull request #${res.number} created` : "Pull request created", "success", 8000);
        if (res.url) ui.actions.toast(res.url, "info", 15000);
        await runtimes.get(hostId)!.loadChanges(workspaceId, { pr: true });
      }
    } catch (err) {
      ui.actions.toast(err instanceof Error ? err.message : String(err), "error", 6000);
    }
  };
}

/** Asks for a host's password when it refuses without one. The web client has a form of its own. */
function usePasswordPrompt() {
  const { ui } = useApp();
  const hostId = useSession((s) => s.activeHostId);
  const error = useSession((s) => {
    const c = hostId ? s.hosts[hostId]?.connection : undefined;
    return c?.status === "disconnected" ? (c.error ?? "") : "";
  });
  useEffect(() => {
    if (IS_WEB || !hostId || !/password/i.test(error) || ui.getState().modal) return;
    ui.actions.openModal({ kind: "password", hostId, refused: /incorrect/i.test(error) });
  }, [hostId, error]);
}

/** A toast the first time each permission request shows up (the status bar keeps the count). */
function usePermissionToasts() {
  const { ui } = useApp();
  const hostId = useSession((s) => s.activeHostId);
  const agents = useSession((s) => (hostId ? s.hosts[hostId]?.agents : undefined));
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!agents) return;
    const waiting = Object.values(agents).flatMap((a) =>
      (a.pendingPermissions ?? []).map((p) => ({ id: `${a.id}:${(p as { id: string }).id}`, kind: (p as { kind?: string }).kind, agent: a.title || "An agent" })),
    );
    if (seen.current === null) {
      seen.current = new Set(waiting.map((w) => w.id)); // don't toast what was already pending at startup
      return;
    }
    const fresh = waiting.filter((w) => !seen.current!.has(w.id));
    for (const w of fresh) seen.current.add(w.id);
    const asks = fresh.find((w) => w.kind === "question");
    if (asks) ui.actions.toast(`${asks.agent} asks a question · press p to answer`, "info", 8000);
    else if (fresh.length) ui.actions.toast("Permission needed · press p to review", "info", 6000);
  }, [agents]);
}
