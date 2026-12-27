import { parseColor, type OptimizedBuffer, type Renderable } from "@opentui/core";
import { useRenderer } from "@opentui/react";
import { useEffect } from "react";
import { cursorLine } from "../keyboard/cursor";
import { focusedMotions } from "../keyboard/motions";
import { useApp, useUi } from "../stores/context";
import { useTheme } from "../theme/theme";

/** Marks the cursor line in Normal mode, and tints the lines selected in Visual mode, over whatever the focused split shows. */
export function VisualLayer() {
  const t = useTheme();
  const { ui } = useApp();
  const v = useUi((s) => s.visual);
  const reading = useUi((s) => s.focus === "main");
  const box = v ? focusedMotions(ui.getState()).box?.() : null;
  if (!v) return reading ? <CursorLine /> : null;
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
    const paint = (buffer: OptimizedBuffer) => {
      if (ui.getState().modal) return;
      const view = focusedMotions(ui.getState());
      const line = cursorLine(view);
      if (line === null) return;
      const box = view.box!()!;
      const { x: left, y, width, height } = box.viewport;
      const row = y + line - box.scrollTop;
      if (row < y || row >= Math.min(y + height, buffer.height)) return;
      const over = [...covers].filter((c) => row >= c.y && row < c.y + c.height);
      const block = left + (view.gutter ?? 0);
      buffer.withBuffers(({ bg, fg }) => {
        for (let x = left; x < Math.min(left + width, buffer.width); x++) {
          if (over.some((c) => x >= c.x && x < c.x + c.width)) continue;
          const at = (row * buffer.width + x) * 4;
          for (let i = 0; i < 3; i++) {
            // Where the terminal's own background shows through, the theme's stands in for it.
            const under = bg[at + 3] ? bg[at + i]! : solid[i]!;
            bg[at + i] = x === block ? green[i]! : Math.round(under + (green[i]! - under) * 0.18);
            if (x === block) fg[at + i] = solid[i]!;
          }
          bg[at + 3] = 255;
        }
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
