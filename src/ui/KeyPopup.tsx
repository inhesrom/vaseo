import { TextAttributes } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/react";
import { nextKeys } from "../keyboard/dispatch";
import { keyLabel } from "../keyboard/keys";
import { useUi } from "../stores/context";
import { useTheme } from "../theme/theme";
import { padEnd, truncate } from "./text";
import { coversText } from "./VisualLayer";

/** After Space (or Ctrl+W): what each next key does. */
export function KeyPopup() {
  const t = useTheme();
  const { width, height } = useTerminalDimensions();
  const pending = useUi((s) => s.pendingKeys);
  const first = pending.find((p) => !/^\d+$/.test(p));
  if (first !== "space" && first !== "ctrl+w") return null;
  const keys = nextKeys(pending);
  if (!keys.length) return null;
  const cols = Math.max(1, Math.min(width >= 120 ? 5 : width >= 90 ? 4 : width >= 60 ? 3 : 2, keys.length));
  const rows = Math.min(Math.max(1, height - 6), Math.ceil(keys.length / cols));
  const cell = Math.floor((width - 4) / cols);
  return (
    <box id="key-popup" ref={coversText} position="absolute" left={0} bottom={1} width={width} height={rows + 4} zIndex={90} backgroundColor={t.raised} paddingTop={1} paddingLeft={2} paddingRight={2} flexDirection="column">
      <text wrapMode="none">
        <span fg={t.accent} attributes={TextAttributes.BOLD}>{pending.map(keyLabel).join(" ")}</span>
        <span fg={t.subtle}>{"   waiting for a key · esc cancels"}</span>
      </text>
      <box height={1} />
      {Array.from({ length: rows }, (_, r) => (
        <text key={r} wrapMode="none">
          {Array.from({ length: cols }, (_, c) => {
            const k = keys[c * rows + r];
            if (!k) return null;
            const label = padEnd(keyLabel(k.key), 6);
            return (
              <span key={c}>
                <span fg={t.accent} attributes={TextAttributes.BOLD}>{label}</span>
                <span fg={k.group ? t.info : t.text}>{padEnd(truncate(k.title + (k.group ? " …" : ""), cell - 8), cell - 6)}</span>
              </span>
            );
          })}
        </text>
      ))}
    </box>
  );
}
