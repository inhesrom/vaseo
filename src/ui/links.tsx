/** Links in text, to the web or to a workspace file: a click opens the one under the pointer, a drag still selects. */
import { TextBufferRenderable, type CliRenderer, type MouseEvent } from "@opentui/core";
import { useRenderer, type BoxProps } from "@opentui/react";
import { useRef } from "react";
import { useApp } from "../stores/context";
import { viewKey } from "../stores/ui";
import { parseFileLink, pathInWorkspace } from "../util/file-link";
import { openUrl } from "../util/open-url";

/** The http(s) addresses written out in a text, without the punctuation of the sentence around them. */
export function findUrls(text: string): { url: string; start: number; end: number }[] {
  return [...text.matchAll(/https?:\/\/[^\s<>"'`│┃]+/gi)].flatMap((m) => {
    let url = m[0];
    if (url.endsWith("…")) return []; // cut short to fit
    for (;;) {
      const last = url.at(-1)!;
      const open = { ")": "(", "]": "[", "}": "{" }[last];
      // A bracket belongs to the address only when it was opened in it.
      if (/[.,;:!?*]/.test(last) || (open && url.split(last).length > url.split(open).length)) url = url.slice(0, -1);
      else break;
    }
    return /^https?:\/\/[^/]/i.test(url) ? [{ url, start: m.index, end: m.index + url.length }] : [];
  });
}

const WIDE = /[\p{Emoji_Presentation}\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u;
const cellsOf = (ch: string) => (/[\p{M}\u200d\ufe0f]/u.test(ch) ? 0 : ch === "\t" || WIDE.test(ch) ? 2 : 1);

/** The address drawn at a column of a line; columns are cells, so wide characters count twice. */
export function urlAtColumn(line: string, column: number): string | undefined {
  let index = 0;
  let cell = 0;
  for (const ch of line) {
    cell += cellsOf(ch);
    if (cell > column) return findUrls(line).find((u) => index >= u.start && index < u.end)?.url;
    index += ch.length;
  }
  return undefined;
}

/** The address under a screen cell of a text, also where it wraps over several rows. */
function urlInText(text: TextBufferRenderable, x: number, y: number): string | undefined {
  const { lineStartCols, lineWidthCols, lineSources } = text.lineInfo;
  const row = y - text.y + text.scrollY;
  const column = x - text.x + text.scrollX;
  const source = lineSources[row];
  if (source === undefined || column < 0 || column >= lineWidthCols[row]!) return undefined;
  const lineStart = lineStartCols[lineSources.indexOf(source)]!;
  return urlAtColumn(text.plainText.split("\n")[source] ?? "", lineStartCols[row]! - lineStart + column);
}

/** What a click under the pointer opens: a link that was drawn there, or a web address in plain text. */
export function linkAt(renderer: Pick<CliRenderer, "getLinkAt">, e: Pick<MouseEvent, "target" | "x" | "y">): string | undefined {
  const drawn = renderer.getLinkAt(e.x, e.y);
  if (drawn && (/^https?:\/\//i.test(drawn) || parseFileLink(drawn))) return drawn;
  return e.target instanceof TextBufferRenderable ? urlInText(e.target, e.x, e.y) : undefined;
}

/** A box whose links open with a click. */
export function Links({ children, cwd, ...box }: BoxProps & { children?: React.ReactNode; /** Where relative file links start; without it file links do nothing. */ cwd?: string | null }) {
  const { ui, store } = useApp();
  const openFile = (target: string) => {
    const file = parseFileLink(target);
    const u = ui.getState();
    if (!file || cwd === undefined || !u.viewHost || !viewKey(u)) return;
    const workspace = store.getState().hosts[u.viewHost]?.workspaces[u.selectedWorkspace[u.viewHost]!];
    const root = workspace?.workspaceDirectory ?? workspace?.projectRootPath ?? cwd;
    const path = root ? pathInWorkspace(file.path, root, cwd) : null;
    if (!path) return ui.actions.toast(`Not in this workspace: ${file.path}`, "info", 5000);
    ui.actions.openFile(path, file.line);
    ui.actions.setFocus("main");
  };
  const renderer = useRenderer();
  const pressed = useRef<{ x: number; y: number; url: string } | null>(null);
  return (
    <box {...box}
      onMouseDown={(e) => {
        const url = e.button === 0 ? linkAt(renderer, e) : undefined;
        pressed.current = url ? { x: e.x, y: e.y, url } : null;
      }}
      onMouseUp={(e) => {
        const at = pressed.current;
        pressed.current = null;
        if (!at || e.button !== 0 || e.x !== at.x || e.y !== at.y) return;
        if (!/^https?:/i.test(at.url)) return openFile(at.url);
        if (!openUrl(at.url)) ui.actions.toast(`Couldn't open it: ${at.url}`, "error", 6000);
      }}>
      {children}
    </box>
  );
}
