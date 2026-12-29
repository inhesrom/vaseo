// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
/**
 * One file's diff, as a tab. Esc closes it and returns to the panel it came from.
 */
import { TOUCH } from "../../util/touch";
import { TextAttributes, type ScrollBoxRenderable } from "@opentui/core";
import { flushSync, useKeyboard, useRenderer } from "@opentui/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { viewShouldIgnore } from "../../keyboard/dispatch";
import { changesKey } from "../../stores/session";
import { useApp, useSession } from "../../stores/context";
import { emptyChanges } from "../../paseo/changes";
import { panelShown } from "../../stores/ui";
import { useTheme } from "../../theme/theme";
import { truncate } from "../text";
import { useLeafIsFocused } from "../workspace/leaf-context";
import { scrollKeys } from "../workspace/scroll-keys";
import { findLine } from "../workspace/find-line";
import { cursorLine, moveCursorTo } from "../../keyboard/cursor";
import { focusedMotions, useMotions, type Motions } from "../../keyboard/motions";
import { mixHex } from "../../theme/color";
import { fileGlyph, hunkHeader, prBadge } from "./model";
import { drawnLine, itemsBetween, layoutRows } from "./rows";
import { isRendered, opener, preview } from "../explorer/rendered";
import { syntaxRole, tokenColor } from "./syntax";

/** Stable fallback: a fresh object per render would loop useSyncExternalStore. */
const EMPTY_CHANGES = emptyChanges();

/** How old a diff that was worked out here may get while it is on screen. */
const WORKED_OUT_MS = 20_000;

export function DiffView({ hostId, workspaceId, path, width, height }: { hostId: string; workspaceId: string; path: string; width: number; height: number }) {
  const t = useTheme();
  const { ui, store, runtimes } = useApp();
  const state = useSession((s) => s.changes[changesKey(hostId, workspaceId)] ?? EMPTY_CHANGES);
  const mine = useLeafIsFocused();
  const scrollRef = useRef<ScrollBoxRenderable>(null);
  const files = state.files;
  const index = Math.max(0, files.findIndex((f) => f.path === path));
  const file = files[index];
  const badge = prBadge(state);
  const drawable = !!file && file.path === path && !file.isDeleted && isRendered(path);
  const action = drawable ? opener(file) : null;

  // The daemon leaves files out of a large comparison. Those get worked out here, and the ones next to
  // this file as well, so that going on to them does not take a wait.
  const missing = file?.path === path && file.status === "too_large";
  useEffect(() => {
    if (file?.path !== path) return;
    for (const d of [0, 1, -1]) {
      const near = files[(index + d + files.length) % files.length]!;
      if (near.status !== "too_large" && !near.workedOut) continue;
      void runtimes.get(hostId)?.loadFileDiff(workspaceId, near.path, d ? undefined : WORKED_OUT_MS);
    }
  }, [hostId, workspaceId, path, file]);
  const openFile = missing && !file.isDeleted ? () => ui.actions.openFile(path) : null;

  const step = (delta: number) => {
    const next = files[(index + delta + files.length) % files.length];
    if (next) ui.actions.setDiffPath(next.path);
  };

  useKeyboard((k) => {
    if (viewShouldIgnore(k)) return;
    if (ui.getState().focus !== "main" || !mine()) return;
    if (scrollKeys(k, focusedMotions(ui.getState()), height)) return;
    if (!k.ctrl && !k.meta && !k.option && !k.shift) {
      if (k.name === "o" && !action && file?.workedOut && openFile) return openFile();
      if (k.name === "o" && action) return action.open({ ui, store, runtimes }, hostId, workspaceId);
      if (k.name === "r" && drawable) return preview({ ui }, path);
    }
    if (k.name === "escape") {
      ui.actions.setDiffPath(null);
      return ui.actions.setFocus(panelShown(ui.getState()) ? "panel" : "main");
    }
  });

  const found = useRef(-1);
  const inner = Math.max(10, width - 1);
  // Added and removed code is a tinted row, not a +/- prefix. Tints blend with the solid
  // overlay colour: the theme's own background may be transparent.
  const addBg = mixHex(t.success, t.overlay, 0.22) ?? t.element;
  const delBg = mixHex(t.error, t.overlay, 0.22) ?? t.element;
  const maxNo = file ? Math.max(1, ...file.hunks.flatMap((h) => [h.oldStart + h.oldCount, h.newStart + h.newCount])) : 1;
  const gutterW = String(maxNo).length;
  const codeW = Math.max(4, inner - gutterW - 2);
  // Long lines wrap, so places are counted in rows.
  const layout = useMemo(() => layoutRows(file?.hunks ?? [], codeW), [file, codeW]);
  // Only the rows near the screen are drawn: the screen it is on, one before it and at least one
  // after it, so the next ones are there before you reach them. Counted in screenfuls.
  const page = Math.max(1, height);
  const renderer = useRenderer();
  const [[from, to], setDrawn] = useState<[number, number]>([0, 0]);
  useEffect(() => {
    const bar = scrollRef.current?.verticalScrollBar;
    if (!bar) return;
    let drawn: [number, number] = [-1, -1];
    const look = () => {
      const at = Math.floor((scrollRef.current?.scrollTop ?? 0) / page);
      // Selected text is read from what is drawn, so while the mouse selects nothing goes away.
      const next: [number, number] = renderer.getSelection()?.isDragging ? [Math.min(drawn[0], at), Math.max(drawn[1], at)] : [at, at];
      if (next[0] === drawn[0] && next[1] === drawn[1]) return;
      drawn = next;
      setDrawn(next);
    };
    // In step with the scrolling, so that a jump never shows an empty screen first.
    const moved = () => flushSync(look);
    look();
    bar.on("change", moved);
    return () => void bar.off("change", moved);
  }, [page]);
  const end = Math.floor(layout.total / page);
  const [first, last] = itemsBetween(layout, (Math.min(from, end) - 1) * page, (Math.min(to, end) + 3) * page);
  const view: Motions = {
    box: () => scrollRef.current,
    doc: path,
    gutter: gutterW + 2,
    file: step,
    hunk: (d) => {
      const line = cursorLine(view);
      const starts = layout.changes;
      if (line === null || !starts.length) return;
      const at = d > 0 ? starts.findIndex((x) => x > line) : starts.findLastIndex((x) => x < line);
      const to = at < 0 ? (d > 0 ? starts.length - 1 : 0) : at + d - Math.sign(d);
      const start = starts[Math.max(0, Math.min(starts.length - 1, to))]!;
      moveCursorTo(view, start, start);
    },
    find: (q, d) => findLine(layout.texts, q, d, found, view, layout.at),
  };
  useMotions(view);
  /** One row as coloured spans (daemon tokens), or plain text when there are none. */
  const code = (tokens: { text: string; style: string | null }[], coloured: boolean, dim: boolean) =>
    tokens.map((tk, i) => (
      <span key={i} fg={coloured ? tokenColor(tk.style, t, dim) : dim ? t.muted : t.text} attributes={syntaxRole(tk.style) === "comment" ? TextAttributes.ITALIC : TextAttributes.NONE}>
        {tk.text}
      </span>
    ));
  const body = (
    <box height={layout.total} paddingTop={layout.starts[first] ?? 0} flexDirection="column" flexShrink={0}>
      {layout.items.slice(first, last).map((item, i) => {
        if (item.hunk) {
          const h = item.hunk;
          return (
            <box key={first + i} height={1} flexShrink={0}>
              <text fg={t.info} wrapMode="none">{truncate(hunkHeader(h.oldStart, h.oldCount, h.newStart, h.newCount), inner)}</text>
            </box>
          );
        }
        const { line, no } = item;
        const { rows, coloured } = drawnLine(line, codeW);
        return (
          <box key={first + i} height={rows.length} flexDirection="column" flexShrink={0} backgroundColor={line.type === "add" ? addBg : line.type === "remove" ? delBg : undefined}>
            {rows.map((row, ri) => (
              <text key={ri} wrapMode="none">
                <span fg={line.type === "context" ? t.subtle : line.type === "add" ? t.success : t.error}>{`${(ri ? "" : String(no)).padStart(gutterW)}  `}</span>
                {code(row, coloured, line.type === "context")}
              </text>
            ))}
          </box>
        );
      })}
    </box>
  );

  // The header is one row: path on the left, counts and the PR badge on the right. Budget the
  // right side first (dropping the badge when narrow), then give the path what is left.
  const counts = file ? `+${file.additions}  −${file.deletions}` : "";
  const position = `  ${index + 1}/${files.length}`;
  const badgeText = inner >= 72 ? `  ${truncate(badge.text, 26)}` : "";
  const openText = action ? `  o ${action.title === "preview" ? "preview" : "open ↗"}` : "";
  const rightLen = counts.length + position.length + badgeText.length + openText.length;
  const renamed = file && file.oldPath && file.oldPath !== file.path ? `  ← ${truncate(file.oldPath, 18)}` : "";
  const pathW = Math.max(8, inner - rightLen - 4 - renamed.length);

  return (
    <box flexDirection="column" width="100%" height="100%">
      <box height={1} flexShrink={0} flexDirection="row" justifyContent="space-between">
        <text wrapMode="none">
          <span fg={file?.isNew ? t.success : file?.isDeleted ? t.error : t.warning}>{`${file ? fileGlyph(file) : "?"} `}</span>
          <span fg={t.text}>{truncate(path, pathW)}</span>
          {renamed ? <span fg={t.subtle}>{renamed}</span> : null}
        </text>
        <box flexDirection="row" flexShrink={0}>
          <text wrapMode="none">
            {file ? <span fg={t.success}>{`+${file.additions}`}</span> : null}
            {file ? <span fg={t.subtle}>{"  "}</span> : null}
            {file ? <span fg={t.error}>{`−${file.deletions}`}</span> : null}
            <span fg={t.subtle}>{position}</span>
            {badgeText ? <span fg={badge.tone === "err" ? t.error : t.subtle}>{badgeText}</span> : null}
          </text>
          {action ? <box id="open-changed" onMouseDown={(e) => { if (e.button === 0) action.open({ ui, store, runtimes }, hostId, workspaceId); }}><text fg={t.accent} wrapMode="none" selectable={false}>{openText}</text></box> : null}
        </box>
      </box>
      <box height={1} flexShrink={0} />
      <scrollbox ref={scrollRef} flexGrow={1} scrollY viewportCulling contentOptions={{ flexDirection: "column", paddingRight: 1 }}>
        {!file ? (
          <box flexShrink={0}>
            <text fg={t.muted}>{state.loading ? "Loading diff…" : "This file is no longer in the changes list"}</text>
          </box>
        ) : file.status === "binary" ? (
          <box flexShrink={0}><text fg={t.muted}>{"Binary file — no text diff"}</text></box>
        ) : missing && !file.workedOut ? (
          <box flexShrink={0}><text fg={t.muted}>{"Reading this file's changes…"}</text></box>
        ) : missing ? (
          <box flexShrink={0} flexDirection="column">
            <text fg={t.muted} wrapMode="word">{"Paseo leaves this file out because the whole comparison is over 2 MB, and its changes could not be worked out from the commits."}</text>
            {openFile ? <box marginTop={1} height={1} onMouseDown={(e) => { if (e.button === 0) openFile(); }}><text fg={t.accent} selectable={false}>{action ? "Open the file" : "o  Open the file"}</text></box> : null}
          </box>
        ) : file.hunks.length === 0 ? (
          <box flexShrink={0}><text fg={t.muted}>{"No text changes (mode or metadata only)"}</text></box>
        ) : (
          body
        )}
      </scrollbox>
      <box height={TOUCH ? 2 : 1} flexShrink={0} onMouseDown={() => { if (TOUCH) { ui.actions.openPanel(ui.getState().panelTab); } }}>
        <text fg={t.subtle} wrapMode="none">{TOUCH ? "‹ Back to list" : `${action ? `${action.title === "preview" ? "" : "r page · "}o ${action.title} · ` : ""}]c [c change · ]f [f file · / search · v copy · esc close`}</text>
      </box>
    </box>
  );
}
