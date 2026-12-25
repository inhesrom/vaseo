import { useTerminalDimensions } from "@opentui/react";
import { useEffect, useMemo, useState } from "react";
import { useActiveHost, useApp, useUi } from "../../stores/context";
import { tabsKey } from "../../stores/ui";
import { useTheme } from "../../theme/theme";
import { workspaceLabel } from "../sidebar/model";
import { workspaceStatusGlyph } from "../status";
import { defaultTabs } from "../workspace/open-tabs";
import { parseTab, tabId } from "../workspace/layout-model";
import { tabTitle } from "../workspace/TabBar";
import { useSelectedWorkspace } from "../workspace/use-workspace";
import { Overlay, overlayInner } from "./Overlay";
import { SelectList, type ListItem } from "./SelectList";

/** Agents, terminals, workspaces and files in one list; what you use most is on top. */
export function JumpModal({ only }: { only?: "files" | "tabs" }) {
  const t = useTheme();
  const { ui, runtimes } = useApp();
  const { width, height } = useTerminalDimensions();
  const host = useActiveHost();
  const { hostId, workspaceId } = useSelectedWorkspace();
  const collapsed = useUi((s) => s.hiddenWorkspaces);
  const [files, setFiles] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (only === "tabs" || !hostId || !workspaceId) return;
    let current = true;
    runtimes.get(hostId)?.mentionFiles(workspaceId).then((f) => current && setFiles(f)).catch((e: unknown) => current && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      current = false;
    };
  }, [hostId, workspaceId, only]);

  const items = useMemo<ListItem[]>(() => {
    if (!host || !hostId) return [];
    const out: ListItem[] = [];
    if (only !== "files") {
      const spaces = Object.values(host.workspaces).filter((w) => !w.archivingAt && !collapsed[tabsKey(hostId, w.id)]);
      // The workspace on screen first, then the others.
      spaces.sort((a, b) => Number(b.id === workspaceId) - Number(a.id === workspaceId) || (Date.parse(b.activityAt ?? "") || 0) - (Date.parse(a.activityAt ?? "") || 0));
      for (const w of spaces) {
        for (const id of defaultTabs(host, w.id)) {
          const { kind, ref } = parseTab(id);
          const a = kind === "agent" ? host.agents[ref] : undefined;
          const waiting = !!a?.pendingPermissions?.length;
          out.push({
            id: `tab\n${w.id}\n${id}`,
            label: tabTitle(id, host.agents, host.terminals),
            hint: `${workspaceLabel(w).slice(0, 22)}  ${kind}`,
            marker: kind === "terminal" ? { glyph: "❯", color: t.term } : waiting ? { glyph: "▲", color: t.warning } : { glyph: a?.status === "running" ? "●" : "○", color: a?.status === "running" ? t.info : t.subtle },
          });
        }
      }
      for (const w of spaces) out.push({ id: `space\n${w.id}`, label: workspaceLabel(w), hint: "workspace", marker: { glyph: workspaceStatusGlyph(w.status, t).glyph.trim() || "○", color: workspaceStatusGlyph(w.status, t).color } });
    }
    for (const f of files ?? []) out.push({ id: `file\n${f}`, label: f, hint: only ? "" : "file", marker: { glyph: "≡", color: t.muted } });
    return out;
  }, [host?.workspaces, host?.agents, host?.terminals, files, only, workspaceId]);

  const h = Math.min(24, height - 2);
  const inner = overlayInner(84, width);
  return (
    <Overlay title={only === "files" ? "Find a file" : "Jump to"} width={84} height={h} footer={`⏎ open · ↑↓ move · esc close${files === null && !error && only !== "tabs" ? " · reading files…" : ""}`}>
      <SelectList
        items={items}
        width={inner}
        height={h - 2}
        placeholder={error ? `Files could not be read: ${error}` : only === "files" ? "File name or path" : "Agent, terminal, workspace or file"}
        onCancel={() => ui.actions.closeModal()}
        onSelect={(it) => {
          ui.actions.closeModal();
          if (!hostId) return;
          const [kind, a, b] = it.id.split("\n") as [string, string, string | undefined];
          if (kind === "file") {
            if (workspaceId) ui.actions.showTab(tabsKey(hostId, workspaceId), tabId("file", a));
          } else {
            ui.actions.selectWorkspace(hostId, a);
            ui.actions.setCursor(`${hostId}:ws:${a}`);
            if (b) ui.actions.showTab(tabsKey(hostId, a), b);
          }
          ui.actions.setFocus("main");
        }}
      />
    </Overlay>
  );
}
