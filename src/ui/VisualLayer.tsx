import { focusedMotions } from "../keyboard/motions";
import { useApp, useUi } from "../stores/context";
import { useTheme } from "../theme/theme";

/** Tints the lines selected in Visual mode, over whatever the focused split shows. */
export function VisualLayer() {
  const t = useTheme();
  const { ui } = useApp();
  const v = useUi((s) => s.visual);
  const box = v ? focusedMotions(ui.getState()).box?.() : null;
  if (!v || !box) return null;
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
