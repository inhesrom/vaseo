// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { TextAttributes } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/react";
import { useActiveHost, useSession, useUi } from "../stores/context";
import { changesKey } from "../stores/session";
import type { UiState } from "../stores/ui";
import { useTheme, type Theme } from "../theme/theme";
import { keyLabel } from "../keyboard/keys";
import { checkKind } from "./explorer/pr-model";
import { workspaceBranch, workspaceLabel } from "./sidebar/model";
import { truncate } from "./text";
import { useSelectedWorkspace } from "./workspace/use-workspace";

export type Mode = "NORMAL" | "INSERT" | "TERMINAL" | "VISUAL" | "SPACE" | "COMMAND";

/** What typed keys mean right now. */
export function modeOf(s: Pick<UiState, "focus" | "modal" | "visual" | "pendingKeys">): Mode {
  if (s.modal) return s.modal.kind === "prompt" ? "COMMAND" : "NORMAL";
  if (s.visual) return "VISUAL";
  if (s.pendingKeys.includes("space")) return "SPACE";
  return s.focus === "composer" || s.focus === "btw" ? "INSERT" : s.focus === "terminal" ? "TERMINAL" : "NORMAL";
}
const modeColor = (m: Mode, t: Theme) => (m === "INSERT" ? t.success : m === "TERMINAL" ? t.term : m === "VISUAL" || m === "SPACE" || m === "COMMAND" ? t.accent : t.info);

/** One line: the mode, where you are, what changed, who is waiting, and the host. */
export function StatusBar() {
  const t = useTheme();
  const { width } = useTerminalDimensions();
  const host = useActiveHost();
  const { hostId, workspace, tabs } = useSelectedWorkspace();
  const mode = useUi(modeOf);
  const typed = useUi((s) => s.pendingKeys);
  const search = useUi((s) => s.search);
  const visual = useUi((s) => s.visual);
  const pr = useSession((s) => (hostId && workspace ? s.changes[changesKey(hostId, workspace.id)]?.pr : null));
  const agents = host ? Object.values(host.agents).filter((a) => !a.archivedAt) : [];
  const waiting = agents.filter((a) => a.pendingPermissions?.length).length;
  const running = agents.filter((a) => a.status === "running").length;
  const agent = tabs.active ? host?.agents[tabs.active] : undefined;
  const usage = agent?.lastUsage;
  const share = usage?.contextWindowUsedTokens && usage.contextWindowMaxTokens ? Math.min(1, usage.contextWindowUsedTokens / usage.contextWindowMaxTokens) : null;
  const c = host?.connection;
  const problem =
    !c ? "no host"
    : c.status === "connecting" ? "connecting…"
    : c.status === "disconnected" ? `offline${c.retryAt ? ` · retry ${Math.max(0, Math.ceil((c.retryAt - Date.now()) / 1000))}s` : ""}`
    : null;
  const branch = workspace ? workspaceBranch(workspace) : null;
  const name = workspace ? workspaceLabel(workspace) : "";
  const failing = pr?.checks.some((x) => checkKind(x.status) === "fail");
  const pending = pr?.checks.some((x) => checkKind(x.status) === "pending");
  const filled = share === null ? 0 : Math.round(share * 8);

  return (
    <box height={1} flexShrink={0} flexDirection="row" justifyContent="space-between" backgroundColor={t.element} overflow="hidden">
      <text wrapMode="none">
        <span fg={t.element === "transparent" ? t.overlay : t.panel === "transparent" ? t.overlay : t.panel} bg={modeColor(mode, t)} attributes={TextAttributes.BOLD}>{` ${mode} `}</span>
        <span fg={t.text}>{`  ${truncate(name, Math.max(8, Math.floor(width / 4)))}`}</span>
        {width >= 90 && branch && branch !== name ? <span fg={t.subtle}>{`  ${truncate(branch, 28)}`}</span> : null}
        {width >= 60 && workspace?.diffStat && workspace.diffStat.additions + workspace.diffStat.deletions > 0 ? (
          <>
            <span fg={t.success}>{`  +${workspace.diffStat.additions}`}</span>
            <span fg={t.error}>{` −${workspace.diffStat.deletions}`}</span>
          </>
        ) : null}
        {width >= 70 && pr ? (
          <>
            <span fg={t.muted}>{`  PR ${pr.number ?? ""} `}</span>
            <span fg={failing ? t.error : pending ? t.warning : t.success}>{failing ? "✗" : pending ? "◌" : "✓"}</span>
          </>
        ) : null}
        {waiting ? <span fg={t.warning}>{`   ▲ ${waiting} waiting${width >= 80 ? " · p" : ""}`}</span> : null}
        {running && width >= 80 ? <span fg={t.info}>{`   ● ${running} running`}</span> : null}
      </text>
      <text wrapMode="none">
        {visual ? <span fg={t.accent}>{`${Math.abs(visual.anchor - visual.cursor) + 1} lines · y copies  `}</span> : null}
        {typed.length && !typed.includes("space") ? <span fg={t.accent}>{`${typed.map(keyLabel).join("")}  `}</span> : null}
        {search && width >= 60 ? <span fg={t.muted}>{`/${truncate(search.query, 20)} ${search.at ?? "none"}  `}</span> : null}
        {problem ? <span fg={c?.status === "connecting" ? t.warning : t.error}>{`${problem}  `}</span> : null}
        {share !== null && width >= 100 ? (
          <>
            <span fg={share > 0.85 ? t.warning : t.accent}>{"▰".repeat(filled)}</span>
            <span fg={t.subtle}>{"▱".repeat(8 - filled)}</span>
          </>
        ) : null}
        {share !== null && width >= 50 ? <span fg={t.muted}>{` ${Math.round(share * 100)}%  `}</span> : null}
        {width >= 80 && host ? <span fg={t.subtle}>{`${truncate(host.config.label, 20)} `}</span> : null}
        <span fg={!c || c.status === "disconnected" ? t.error : c.status === "connecting" ? t.warning : t.success}>{"● "}</span>
      </text>
    </box>
  );
}
