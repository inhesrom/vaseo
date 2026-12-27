import { parseColor, type OptimizedBuffer, type Renderable } from "@opentui/core";
import { useRenderer } from "@opentui/react";
import { useEffect } from "react";
import { cursorLine, cursorPos } from "../keyboard/cursor";
import { focusedMotions } from "../keyboard/motions";
import { useApp, useUi } from "../stores/context";
import { useTheme } from "../theme/theme";
import { cellSpan } from "./text";

/** Marks the cursor in Normal mode, and tints what is selected in Visual mode, over whatever the focused split shows. */
export function VisualLayer() {
  const t = useTheme();
  const { ui } = useApp();
  const v = useUi((s) => s.visual);
  const reading = useUi((s) => s.focus === "main");
  const box = v ? focusedMotions(ui.getState()).box?.() : null;
  if (!v || focusedMotions(ui.getState()).text) return reading ? <CursorLine /> : null;
  if (!box) return null;
  const { x, y, width, height } = box.viewport;
  const first = Math.max(0, Math.min(v.anchor, v.cursor) - box.scrollTop);
  const last = Math.min(height - 1, Math.max(v.anchor, v.cursor) - box.scrollTop);
  const cursor = v.cursor - box.scrollTop;
  if (last < first) return null;
  return (
    <>
      <box id="visual" position="absolute" left={x} top={y + first} width={width} height={last - first + 1} zIndex={40} backgroundColor={`${t.accent}40`} />
      <box position="absolute" left={x} top={y + Math.max(0, Math.min(height - 1, cursor))} width={1} height={1} zIndex={41} backgroundColor={t.accent} />
    </>
  );
}

/** What can lie over the text while it is being read; dialogs hide the cursor altogether. */
export const covers = new Set<Renderable>();
export const coversText = (el: Renderable | null) => {
  if (!el) return;
  covers.add(el);
  return () => void covers.delete(el);
};

/**
 * Colours cells of the finished frame instead of laying out a box: the conversation can scroll or grow
 * without anything here changing, and drawing over text would drop the links in it.
 */
function CursorLine() {
  const t = useTheme();
  const { ui } = useApp();
  const renderer = useRenderer();
  useEffect(() => {
    const channels = (color: string) => parseColor(color).toInts();
    const green = channels(t.success);
    const solid = channels(t.overlay);
    const mauve = channels(t.accent);
    const paint = (buffer: OptimizedBuffer) => {
      const { modal, visual } = ui.getState();
      if (modal) return;
      const view = focusedMotions(ui.getState());
      const at = visual ? { line: visual.cursor, col: visual.col } : { line: cursorLine(view), col: cursorPos(view)?.col };
      const box = view.box?.();
      if (at.line === null || !box) return;
      const { x: left, y, width, height } = box.viewport;
      const right = Math.min(left + width, buffer.width);
      const text = left + (view.gutter ?? 0);
      /** Screen columns of a character, or the first column where there are none. */
      const cells = (line: number, col: number | undefined) => {
        if (!view.text || col === undefined) return [text, text + 1] as const;
        const { from, width: w } = cellSpan(view.text.lines[line] ?? "", col);
        const x = text + from - view.text.pan();
        return [x, x + w] as const;
      };
      buffer.withBuffers(({ bg, fg }) => {
        const colour = (line: number, from: number, to: number, color: number[], share: number, invert = false) => {
          const row = y + line - box.scrollTop;
          if (row < y || row >= Math.min(y + height, buffer.height)) return;
          const over = [...covers].filter((c) => row >= c.y && row < c.y + c.height);
          for (let x = Math.max(left, from); x < Math.min(right, to); x++) {
            if (over.some((c) => x >= c.x && x < c.x + c.width)) continue;
            const cell = (row * buffer.width + x) * 4;
            for (let i = 0; i < 3; i++) {
              // Where the terminal's own background shows through, the theme's stands in for it.
              const under = bg[cell + 3] ? bg[cell + i]! : solid[i]!;
              bg[cell + i] = Math.round(under + (color[i]! - under) * share);
              if (invert) fg[cell + i] = solid[i]!;
            }
            bg[cell + 3] = 255;
          }
        };
        if (visual) {
          const forward = visual.anchor < visual.cursor || (visual.anchor === visual.cursor && (visual.anchorCol ?? 0) <= (visual.col ?? 0));
          const [first, last] = forward ? [visual.anchor, visual.cursor] : [visual.cursor, visual.anchor];
          const [firstCol, lastCol] = forward ? [visual.anchorCol, visual.col] : [visual.col, visual.anchorCol];
          for (let line = Math.max(first, box.scrollTop); line <= Math.min(last, box.scrollTop + height); line++) {
            const end = cells(line, Infinity)[0];
            colour(line, visual.chars && line === first ? cells(line, firstCol)[0] : text, visual.chars ? (line === last ? cells(line, lastCol)[1] : Math.max(end, text + 1)) : right, mauve, 0.3);
          }
        } else colour(at.line!, left, right, green, 0.18);
        const [from, to] = cells(at.line!, at.col);
        colour(at.line!, from, to, green, 1, true);
      });
    };
    renderer.addPostProcessFn(paint);
    renderer.requestRender();
    return () => {
      renderer.removePostProcessFn(paint);
      renderer.requestRender();
    };
  }, [renderer, t]);
  return null;
}
