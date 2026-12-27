/**
 * One file's contents, as a tab. Plain text with a
 * line-number gutter, or an HTML file as the document it describes; large files are cut at a size cap, binary files say so.
 */
import { TOUCH } from "../../util/touch";
import type { ScrollBoxRenderable, TextRenderable } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FileContent } from "../../paseo/files";
import { viewShouldIgnore } from "../../keyboard/dispatch";
import { useApp, useUi } from "../../stores/context";
import { useTheme } from "../../theme/theme";
import { useSyntaxStyle } from "../../theme/syntax";
import { Markdown } from "../agent/Markdown";
import { isImagePath } from "../images";
import { Links } from "../links";
import { besidePage, htmlToMarkdown, isHtmlPath, openPage } from "./html";
import { colAtCell, truncate } from "../text";
import { useLeafIsFocused } from "../workspace/leaf-context";
import { scrollKeys } from "../workspace/scroll-keys";
import { findInText } from "../workspace/find-line";
import { jumpToLine, moveTextCursor } from "../../keyboard/cursor";
import { focusedMotions, useMotions, type Motions } from "../../keyboard/motions";

const formatSize = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

const OPEN = "  open ↗";

/** Gutter and code columns as two newline-joined strings, so each is one renderable. */
export function fileColumns(text: string): { gutter: string; code: string; lines: number; text: string[] } {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  const w = String(lines.length).length;
  return {
    gutter: lines.map((_, i) => `${String(i + 1).padStart(w)} │`).join("\n"),
    code: lines.map((l) => l.replace(/\t/g, "  ")).join("\n"),
    lines: lines.length,
    text: lines,
  };
}

export function FileView({ hostId, workspaceId, path, width, height }: { hostId: string; workspaceId: string; path: string; width: number; height: number }) {
  const t = useTheme();
  const { ui, store, runtimes } = useApp();
  const syntaxStyle = useSyntaxStyle();
  const mine = useLeafIsFocused();
  const scrollRef = useRef<ScrollBoxRenderable>(null);
  const picture = isImagePath(path);
  const loadImage = useCallback((source: string) => runtimes.get(hostId)!.workspaceImage(workspaceId, source), [runtimes, hostId, workspaceId]);
  const [content, setContent] = useState<FileContent | null>(null);
  const html = isHtmlPath(path);
  const [source, setSource] = useState(false);
  const page = useMemo(() => (html && !source && content?.kind === "text" ? htmlToMarkdown(content.text) : null), [html, source, content]);
  const pageImage = useCallback((src: string) => loadImage(besidePage(path, src)), [loadImage, path]);
  const openInBrowser = async () => {
    const host = store.getState().hosts[hostId];
    const workspace = host?.workspaces[workspaceId];
    const runtime = runtimes.get(hostId);
    if (!workspace || !runtime) return;
    const ok = await openPage(runtime, host!.config.url, workspace, path).catch(() => false);
    if (!ok) ui.actions.toast(`Couldn't open ${path}`, "error", 6000);
  };

  useEffect(() => {
    let current = true; // a late answer for a file we've left must not overwrite the new one
    setContent(null);
    setSource(false);
    if (picture) return;
    void runtimes.get(hostId)?.readFile(workspaceId, path).then((c) => current && setContent(c));
    return () => {
      current = false;
    };
  }, [hostId, workspaceId, path]);

  useKeyboard((k) => {
    if (viewShouldIgnore(k)) return;
    const u = ui.getState();
    if (u.focus !== "main" || !mine()) return;
    if (html && !k.ctrl && !k.meta && !k.option && !k.shift) {
      if (k.name === "r") return setSource((s) => !s);
      if (k.name === "o") return void openInBrowser();
    }
    scrollKeys(k, focusedMotions(ui.getState()), height);
  });

  const cols = useMemo(() => (content?.kind === "text" && page === null ? fileColumns(content.text) : null), [content, page]);
  const codeRef = useRef<TextRenderable>(null);
  const view: Motions = {
    box: () => scrollRef.current,
    doc: page === null ? path : `${path} (page)`,
    gutter: cols ? String(cols.lines).length + 3 : 0,
    ...(cols ? {
      text: {
        lines: cols.text,
        pan: (to) => {
          if (codeRef.current && to !== undefined) codeRef.current.scrollX = to;
          return codeRef.current?.scrollX ?? 0;
        },
      },
      find: (q, d) => findInText(view, q, d),
    } : {}),
  };
  useMotions(view);
  const goTo = useUi((s) => (s.fileLine?.path === path ? s.fileLine : null));
  useEffect(() => {
    const box = scrollRef.current;
    if (!goTo || !box || content?.kind !== "text" || !mine()) return;
    if (page !== null) return setSource(true); // lines are lines of the source
    // The text has no height until it has been laid out.
    box.afterLayout(() => jumpToLine(view, goTo.line - 1));
    ui.actions.fileLineShown();
  }, [goTo, content, page]);
  const inner = Math.max(10, width - 1);
  const meta =
    content?.kind === "text" ? `${cols ? `${cols.lines} lines` : "page"} · ${formatSize(content.size)}${content.truncated ? " · truncated" : ""}`
    : content && content.kind !== "error" ? `${content.kind} · ${formatSize(content.size)}`
    : "";

  return (
    <box flexDirection="column" width="100%" height="100%">
      <box height={1} flexShrink={0} flexDirection="row" justifyContent="space-between">
        <text fg={t.text} wrapMode="none">{truncate(path, Math.max(10, inner - meta.length - (html ? OPEN.length : 0) - 2))}</text>
        <box flexDirection="row" flexShrink={0}>
          <text fg={t.subtle} wrapMode="none">{meta}</text>
          {html ? <box id="open-page" onMouseDown={(e) => { if (e.button === 0) void openInBrowser(); }}><text fg={t.accent} wrapMode="none" selectable={false}>{OPEN}</text></box> : null}
        </box>
      </box>
      <box height={1} flexShrink={0} />
      <scrollbox ref={scrollRef} flexGrow={1} scrollY onMouseDown={(e) => {
        const box = scrollRef.current;
        if (e.button !== 0 || !cols || !box) return;
        const line = Math.min(cols.lines - 1, e.y - box.viewport.y + box.scrollTop);
        moveTextCursor(view, { line, col: colAtCell(cols.text[line]!, e.x - box.viewport.x - view.gutter! + view.text!.pan()) });
      }} contentOptions={{ flexDirection: "column", paddingRight: 1 }}>
        {picture ? (
          <image-view key={path} source={path} load={loadImage} label={path} color={t.muted} maxRows={Math.max(4, height - 4)} />
        ) : content === null ? (
          <box flexShrink={0}><text fg={t.muted}>{"Loading…"}</text></box>
        ) : content.kind === "error" ? (
          <box flexShrink={0}><text fg={t.error} wrapMode="word">{content.message}</text></box>
        ) : content.kind !== "text" ? (
          <box flexShrink={0}><text fg={t.muted}>{`${content.kind === "image" ? "Image" : "Binary file"} — not shown here`}</text></box>
        ) : page !== null ? (
          page ? (
            <Links flexShrink={0} width={Math.min(inner, 100)}>
              <Markdown content={page} syntaxStyle={syntaxStyle} fg={t.text} loadImage={pageImage} />
            </Links>
          ) : (
            <box flexShrink={0}><text fg={t.muted} wrapMode="word">{"This page has no text of its own; scripts may draw it. Press o to open it in a browser, or r for its source."}</text></box>
          )
        ) : (
          <box flexDirection="row" flexShrink={0}>
            <box flexShrink={0} paddingRight={1}><text fg={t.subtle} wrapMode="none">{cols!.gutter}</text></box>
            <text ref={codeRef} fg={t.text} wrapMode="none" flexGrow={1} flexShrink={1} minWidth={0}>{cols!.code}</text>
          </box>
        )}
      </scrollbox>
      <box height={TOUCH ? 2 : 1} flexShrink={0} onMouseDown={() => { if (TOUCH) { ui.actions.openPanel(ui.getState().panelTab); } }}>
        <text fg={t.subtle} wrapMode="none">{TOUCH ? "‹ Back to list" : page !== null ? "r source · o open in browser · v select · :q close" : `${html ? "r page · o open in browser · " : ""}read-only · hjkl w b e · / search · v V select · yy copy · :q close`}</text>
      </box>
    </box>
  );
}
