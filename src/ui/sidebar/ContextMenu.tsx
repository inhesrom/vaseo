// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { TextAttributes } from "@opentui/core";
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react";
import { useRef, useState } from "react";
import { dialogCount, stepBy } from "../../keyboard/motions";
import { specOf } from "../../keyboard/keys";
import { useApp, useSession, useUi } from "../../stores/context";
import type { SidebarMenuTarget } from "../../stores/ui";
import { TOUCH } from "../../util/touch";
import { useTheme } from "../../theme/theme";
import { copyForUser } from "../../util/clipboard";
import { padEnd, truncate } from "../text";
import { confirmArchiveWorkspace, confirmRemoveProject } from "../../keyboard/commands";
import { menuAgentTarget, menuItems, menuTitle, menuWorkspace, type MenuItem } from "./menu-model";
import { projectKey } from "./model";
import { openNewWorkspace } from "../new-workspace/open";
import { hideWorkspace, setFavourite, setRead, showWorkspace, unhideWorkspace } from "./workspace-actions";

const hintOf = (i: MenuItem) => i.key ?? i.hint ?? "";

/** The menu opens at the click; keep it on screen. */
export function menuPlacement(x: number, y: number, width: number, height: number, term: { width: number; height: number }) {
  return {
    left: Math.max(0, Math.min(x, term.width - width)),
    top: Math.max(0, Math.min(y, term.height - 1 - height)),
  };
}

/** Right-click (or `m`) menu for a sidebar row: open, new agent, copy path, archive. */
export function SidebarMenu({ hostId, target, x, y }: { hostId: string; target: SidebarMenuTarget; x: number; y: number }) {
  const t = useTheme();
  const { ui, store, runtimes } = useApp();
  const term = useTerminalDimensions();
  const renderer = useRenderer();
  const hosts = useSession((s) => s.hosts);
  const host = hosts[hostId];
  const also = (target.kind === "project" ? target.also ?? [] : []).flatMap((p) => {
    const h = hosts[p.hostId];
    return h ? [{ ...p, label: h.config.label, workspaces: h.workspaces }] : [];
  });
  const collapsed = useUi((s) => s.collapsed);
  const hidden = useUi((s) => s.hiddenWorkspaces);
  const showHidden = useUi((s) => s.showHiddenWorkspaces);
  const items = host ? menuItems({ ...host, label: host.config.label, also, collapsed, hidden, showHidden }, hostId, target) : [];
  const title = host ? menuTitle(host, target) : "";
  const [cursor, show] = useState(() => Math.max(0, items.findIndex((i) => !i.disabled)));
  // Keys can arrive faster than React re-renders, so the cursor lives in a ref too.
  const at = useRef(cursor);
  const setCursor = (i: number) => {
    at.current = i;
    show(i);
  };
  const live = useRef({ items });
  live.current = { items };

  const perform = ({ id: action, label, on }: MenuItem) => {
    if (!host) return;
    const w = menuWorkspace(host, target);
    switch (action) {
      case "toggle":
        if (target.kind !== "project") return;
        for (const p of [{ hostId, projectId: target.projectId }, ...also]) ui.actions.toggleCollapsed(projectKey(p.hostId, p.projectId), label === "Collapse");
        return;
      case "open":
        if (w) {
          showWorkspace({ ui, store, runtimes }, hostId, w.id);
          ui.actions.setFocus("main");
        }
        return;
      case "newAgent": {
        const where = menuAgentTarget(host, hostId, target);
        if (!where) return;
        showWorkspace({ ui, store, runtimes }, hostId, where.workspaceId);
        ui.actions.openModal({ kind: "newAgent", target: where });
        return;
      }
      case "newWorkspace": {
        const projectId = target.kind === "project" ? target.projectId : w?.projectId;
        if (projectId) openNewWorkspace({ ui, store }, { hostId, projectId });
        return;
      }
      case "rename":
        if (target.kind === "workspace") ui.actions.openModal({ kind: "renameWorkspace", hostId, workspaceId: target.workspaceId });
        return;
      case "openIn":
        if (target.kind === "workspace") ui.actions.openModal({ kind: "openIn", hostId, workspaceId: target.workspaceId });
        return;
      case "favourite":
        if (w) setFavourite({ ui, store, runtimes, hostId }, w.id);
        return;
      case "hide": {
        if (target.kind === "workspace") hideWorkspace({ ui, store, runtimes, hostId }, target.workspaceId);
        return;
      }
      case "unhide":
        if (target.kind === "workspace") unhideWorkspace({ ui, store, runtimes, hostId }, target.workspaceId);
        return;
      case "read":
      case "unread":
        if (w) void setRead({ ui, store, runtimes, hostId }, w.id, action === "read");
        return;
      case "showHidden":
        ui.actions.toggleHiddenWorkspaces();
        return;
      case "copyPath": {
        const dir = w?.workspaceDirectory ?? w?.projectRootPath;
        if (!dir) return;
        void copyForUser(dir, (s) => renderer.copyToClipboardOSC52(s)).then((ok) =>
          ui.actions.toast(ok ? "Path copied" : "Could not reach the clipboard", ok ? "success" : "error"),
        );
        return;
      }
      case "archive":
        if (w) confirmArchiveWorkspace({ ui, store }, hostId, w.id);
        return;
      case "removeProject":
        if (on) confirmRemoveProject({ ui, store }, on.hostId, on.projectId);
        return;
    }
  };

  const run = (item: MenuItem | undefined) => {
    if (!item || item.disabled) return;
    ui.actions.closeModal();
    perform(item);
  };

  useKeyboard((k) => {
    const { items: list } = live.current;
    const c = at.current;
    const step = (d: number) => {
      const enabled = list.map((i, idx) => (i.disabled ? -1 : idx)).filter((i) => i >= 0);
      if (!enabled.length) return;
      const from = Math.max(0, enabled.indexOf(c));
      setCursor(enabled[stepBy(from, d, enabled.length)]!);
    };
    const n = dialogCount(k);
    if (n === null) return;
    if (k.name === "escape" || k.name === "q" || k.name === "m") return ui.actions.closeModal();
    if (k.name === "down" || k.name === "j" || k.name === "tab") return step(n);
    if (k.name === "up" || k.name === "k") return step(-n);
    if (k.name === "return" || k.name === "enter") return run(list[c]);
    const pressed = specOf(k);
    run(list.find((i) => i.key === pressed));
  });

  const labelW = Math.max(...items.map((i) => i.label.length + (hintOf(i) ? hintOf(i).length + 2 : 0)), title.length, 14);
  const width = Math.min(term.width - 2, labelW + 6);
  const inner = width - 4;
  const row = TOUCH ? 2 : 1;
  const height = items.length * row + 3;
  const { left, top } = menuPlacement(x, y, width, height, term);

  return (
    <>
      {/* Anything outside the menu dismisses it, like a native context menu. */}
      <box position="absolute" left={0} top={0} width={term.width} height={term.height} zIndex={99} onMouseDown={() => ui.actions.closeModal()} />
      <box
        position="absolute"
        left={left}
        top={top}
        width={width}
        height={height}
        zIndex={100}
        backgroundColor={t.raised}
        paddingTop={1}
        paddingLeft={1}
        paddingRight={1}
        flexDirection="column"
      >
        <text fg={t.subtle} flexShrink={0} wrapMode="none">{truncate(title, inner)}</text>
        {items.map((it, i) => {
          const sel = i === cursor && !it.disabled;
          const fg = it.disabled ? t.subtle : it.danger ? t.error : sel ? t.text : t.muted;
          const hint = hintOf(it);
          return (
            <box
              key={it.on ? `${it.id}:${it.on.hostId}` : it.id}
              height={row}
              flexShrink={0}
              backgroundColor={sel ? t.element : undefined}
              onMouseOver={() => !it.disabled && setCursor(i)}
              onMouseDown={(e) => {
                e.stopPropagation();
                run(it);
              }}
            >
              <text wrapMode="none">
                <span fg={fg} attributes={sel ? TextAttributes.BOLD : TextAttributes.NONE}>{padEnd(it.label, inner - hint.length)}</span>
                <span fg={t.subtle}>{hint}</span>
              </text>
            </box>
          );
        })}
      </box>
    </>
  );
}
