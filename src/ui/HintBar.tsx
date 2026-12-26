import { TextAttributes } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/react";
import { useMemo } from "react";
import { resolveCommands } from "../keyboard/commands";
import { fitHints, HINT_GAP, hintsFor } from "../keyboard/hints";
import { useApp, useSession, useSettings, useUi } from "../stores/context";
import { useTheme } from "../theme/theme";

/** Below this height the line is worth more as content. */
export const HINT_MIN_ROWS = 16;

/** One line above the status bar: what the keys do in the focused pane. */
export function HintBar() {
  const t = useTheme();
  const { width } = useTerminalDimensions();
  const app = useApp();
  const keymap = useSettings((s) => s.settings.keymap);
  const commands = useMemo(() => resolveCommands(keymap), [keymap]);
  // Compared as text, so typing and streaming redraw the line only when a hint changes.
  const read = () => JSON.stringify(fitHints(hintsFor({ ...app, quit: () => {} }, commands), width - 2));
  useSession(read);
  const hints = JSON.parse(useUi(read)) as ReturnType<typeof fitHints>;
  return (
    <box id="hint-bar" height={1} flexShrink={0} paddingLeft={1} backgroundColor={t.panel} overflow="hidden">
      <text wrapMode="none">
        {hints.length ? hints.map((h, i) => (
          <span key={`${i}:${h.key}`}>
            <span fg={t.accent} attributes={TextAttributes.BOLD}>{h.key}</span>
            <span fg={t.muted}>{` ${h.title}${" ".repeat(HINT_GAP)}`}</span>
          </span>
        )) : " "}
      </text>
    </box>
  );
}
