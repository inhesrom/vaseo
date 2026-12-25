import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import { useRef, useState } from "react";
import { runLine, suggest } from "../../keyboard/cmdline";
import { activeCommands, commandContext, runCommand } from "../../keyboard/dispatch";
import { focusedMotions } from "../../keyboard/motions";
import { useApp } from "../../stores/context";
import { useTheme } from "../../theme/theme";
import { TOUCH } from "../../util/touch";
import { padEnd, truncate } from "../text";
import { Backdrop } from "./Overlay";

const LABEL = { ":": ":", "/": "/", grep: "search inside files  " } as const;

/** One line of input at the bottom of the screen: commands, searching, and searching files. */
export function PromptModal({ prompt }: { prompt: ":" | "/" | "grep" }) {
  const t = useTheme();
  const { ui } = useApp();
  const { width } = useTerminalDimensions();
  const [text, setText] = useState("");
  const [pick, setPick] = useState(-1);
  const ctx = commandContext();
  const live = useRef({ text, pick });
  live.current = { text, pick };
  const options = prompt === ":" && ctx ? suggest(text, ctx, activeCommands()) : [];
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const submit = () => {
    const chosen = optionsRef.current[live.current.pick];
    const value = chosen ? chosen.text.trim() : live.current.text;
    if (!ctx) return ui.actions.closeModal();
    if (prompt === "/") {
      ui.actions.closeModal();
      if (!value) return ui.actions.setSearch(null);
      const at = focusedMotions(ui.getState()).find?.(value, 1) ?? null;
      ui.actions.setSearch({ query: value, at });
      if (!at) ui.actions.toast(`"${value}" is not here`, "info", 2500);
      return;
    }
    if (prompt === "grep") {
      ui.actions.closeModal();
      return ctx.grep?.(value);
    }
    if (chosen?.text.endsWith(" ")) return setText(chosen.text); // it wants an argument first
    ui.actions.closeModal(); // before running: the command may open a dialog of its own
    const error = runLine(value, ctx, activeCommands(), runCommand);
    if (error) ui.actions.toast(error, "error", 6000);
  };

  useKeyboard((k) => {
    if (k.name === "escape") return ui.actions.closeModal();
    if (k.name === "return" || k.name === "enter") return submit();
    if (!optionsRef.current.length) return;
    const n = optionsRef.current.length;
    if (k.name === "tab" || k.name === "down" || (k.ctrl && k.name === "n")) {
      k.preventDefault();
      return setPick((p) => (p + 1) % n);
    }
    if (k.name === "up" || (k.ctrl && k.name === "p")) {
      k.preventDefault();
      return setPick((p) => (p <= 0 ? n - 1 : p - 1));
    }
  });

  const rows = options.length;
  return (
    <>
      <Backdrop />
      <box position="absolute" left={0} bottom={TOUCH ? 0 : 1} width={width} height={rows + (rows ? 1 : 0) + 3} zIndex={100} backgroundColor={t.raised} flexDirection="column" paddingTop={1} paddingLeft={2} paddingRight={2}>
        {options.map((o, i) => (
          <box key={o.text} height={1} flexShrink={0} backgroundColor={i === pick ? t.element : undefined}>
            <text wrapMode="none">
              <span fg={i === pick ? t.accent : t.muted}>{padEnd(o.text, 22)}</span>
              <span fg={t.subtle}>{truncate(o.title, Math.max(8, width - 30))}</span>
            </text>
          </box>
        ))}
        {rows ? <box height={1} flexShrink={0} /> : null}
        <box height={1} flexShrink={0} flexDirection="row">
          <text fg={t.accent} flexShrink={0}>{LABEL[prompt]}</text>
          <input focused value={text} onInput={(v: string) => {
            setText(v);
            setPick(-1);
          }} flexGrow={1} textColor={t.text} backgroundColor={t.raised} focusedBackgroundColor={t.raised} cursorColor={t.accent} />
        </box>
      </box>
    </>
  );
}
