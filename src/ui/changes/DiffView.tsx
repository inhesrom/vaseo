/**
 * One file's diff, as a tab. Esc closes it and returns to the panel it came from.
 */
import { TOUCH } from "../../util/touch";
import { TextAttributes, type ScrollBoxRenderable } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { useMemo, useRef } from "react";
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
import { fileGlyph, hunkHeader, numberedLines, prBadge } from "./model";
import { isRendered, opener, preview } from "../explorer/rendered";
import { cleanCode, lineTokens, syntaxRole, tokenColor, wrapTokens } from "./syntax";

/** Stable fallback: a fresh object per render would loop useSyncExternalStore. */
const EMPTY_CHANGES = emptyChanges();

/** Beyond this many lines a file is drawn without per-token colour: thousands of spans slow the pane. */
const HIGHLIGHT_LINE_LIMIT = 3000;

export function DiffView({ hostId, workspaceId, path, width, height }: { hostId: string; workspaceId: string; path: string; width: number; height: number }) {
  const t = useTheme();
  const { ui, store, runtimes } = useApp();
  const state = useSession((s) => s.changes[changesKey(hostId, workspaceId)] ?? emptyChanges());
  const mine = useLeafIsFocused();
  const scrollRef = useRef<ScrollBoxRenderable>(null);
  const files = state.files;
  const index = Math.max(0, files.findIndex((f) => f.path === path));
  const file = files[index];
  const badge = prBadge(state);
  const drawable = !!file && file.path === path && !file.isDeleted && isRendered(path);
  const action = drawable ? opener(file) : null;

  const step = (delta: number) => {
    const next = files[(index + delta + files.length) % files.length];
    if (next) ui.actions.setDiffPath(next.path);
  };

  useKeyboard((k) => {
    if (viewShouldIgnore(k)) return;
    if (ui.getState().focus !== "main" || !mine()) return;
    if (scrollKeys(k, focusedMotions(ui.getState()), height)) return;
    if (!k.ctrl && !k.meta && !k.option && !k.shift) {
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
  // Long lines wrap, so places are counted in rows. `starts` is where each change starts; `texts` and `at` are for searching.
  const { hunks, starts, texts, at } = useMemo(() => {
    const starts: number[] = [];
    const texts: string[] = [];
    const at: number[] = [];
    let row = 0;
    const highlight = !!file && file.hunks.reduce((n, h) => n + h.lines.length, 0) <= HIGHLIGHT_LINE_LIMIT;
    const hunks = (file?.hunks ?? []).map((h) => {
      starts.push(row++);
      return numberedLines(h).map(({ line, no }) => {
        const tokens = highlight && line.tokens ? lineTokens(line.tokens, line.content) : null;
        const rows = wrapTokens(tokens ?? [{ text: cleanCode(line.content), style: null }], codeW);
        texts.push(line.content);
        at.push(row);
        row += rows.length;
        return { line, no, rows, coloured: !!tokens };
      });
    });
    return { hunks, starts, texts, at };
  }, [file, codeW]);
  const view: Motions = {
    box: () => scrollRef.current,
    doc: path,
    gutter: gutterW + 2,
    file: step,
    hunk: (d) => {
      const line = cursorLine(view);
      if (line === null || !starts.length) return;
      const at = d > 0 ? starts.findIndex((x) => x > line) : starts.findLastIndex((x) => x < line);
      const to = at < 0 ? (d > 0 ? starts.length - 1 : 0) : at + d - Math.sign(d);
      const start = starts[Math.max(0, Math.min(starts.length - 1, to))]!;
      moveCursorTo(view, start, start);
    },
    find: (q, d) => findLine(texts, q, d, found, view, at),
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
    <box flexDirection="column" flexShrink={0}>
      {file?.hunks.map((h, hi) => (
        <box key={hi} flexDirection="column" flexShrink={0}>
          <box height={1}>
            <text fg={t.info} wrapMode="none">{truncate(hunkHeader(h.oldStart, h.oldCount, h.newStart, h.newCount), inner)}</text>
          </box>
          {hunks[hi]!.map(({ line, no, rows, coloured }, li) => (
            <box key={li} height={rows.length} flexDirection="column" flexShrink={0} backgroundColor={line.type === "add" ? addBg : line.type === "remove" ? delBg : undefined}>
              {rows.map((row, ri) => (
                <text key={ri} wrapMode="none">
                  <span fg={line.type === "context" ? t.subtle : line.type === "add" ? t.success : t.error}>{`${(ri ? "" : String(no)).padStart(gutterW)}  `}</span>
                  {code(row, coloured, line.type === "context")}
                </text>
              ))}
            </box>
          ))}
        </box>
      ))}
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
        ) : file.status === "too_large" ? (
          <box flexShrink={0}><text fg={t.muted}>{"Diff too large to show"}</text></box>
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
