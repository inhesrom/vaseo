import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import { useRef, useState } from "react";
import { COMMANDS } from "../../keyboard/commands";
import { activeCommands } from "../../keyboard/dispatch";
import { conflictsOf, describeConflicts, readKeys, writeKeys } from "../../keyboard/remap";
import { useApp } from "../../stores/context";
import { useTheme } from "../../theme/theme";
import { TOUCH } from "../../util/touch";
import { Backdrop } from "./Overlay";

/** Changes the keys of one command. They are typed as text, so this works on a phone too. */
export function KeysModal({ command }: { command: string }) {
  const t = useTheme();
  const { ui, settings } = useApp();
  const { width } = useTerminalDimensions();
  const defaults = COMMANDS.find((c) => c.id === command);
  const [text, setText] = useState(() => writeKeys(activeCommands().find((c) => c.id === command)?.keys ?? []));
  const live = useRef(text);
  const read = readKeys(text);
  const bad = typeof read === "string";
  const note = bad ? read : describeConflicts(conflictsOf(command, read, activeCommands(), COMMANDS));

  const back = () => ui.actions.openModal({ kind: "settings", section: "keyboard", row: command });
  const save = () => {
    const keys = readKeys(live.current);
    if (typeof keys === "string") return;
    const keymap = { ...settings.getState().settings.keymap };
    // Empty, or the same as before: follow the defaults again.
    if (!keys.length || writeKeys(keys) === writeKeys(defaults?.keys ?? [])) delete keymap[command];
    else keymap[command] = keys;
    settings.actions.update({ keymap });
    back();
  };
  useKeyboard((k) => {
    if (k.name === "escape") return back();
    if (k.name === "return" || k.name === "enter") return save();
  });

  return (
    <>
      <Backdrop />
      <box position="absolute" left={0} bottom={TOUCH ? 0 : 1} width={width} height={8} zIndex={100} backgroundColor={t.raised} flexDirection="column" paddingTop={1} paddingLeft={2} paddingRight={2}>
        <text fg={t.text} wrapMode="none">{`Keys for "${(defaults?.title ?? command).replace(/…$/, "")}"`}</text>
        <text fg={t.subtle} wrapMode="none">{width < 50 ? "space w v or ctrl+k. Empty: default" : "Write them like: space w v or ctrl+k. Leave empty for the default."}</text>
        <box height={1} flexShrink={0} />
        <input focused value={text} onInput={(v: string) => {
          live.current = v;
          setText(v);
        }} textColor={t.text} backgroundColor={t.element} focusedBackgroundColor={t.element} cursorColor={t.accent} />
        <text fg={bad ? t.error : t.warning} wrapMode="none">{note || " "}</text>
        <box flexDirection="row" gap={3}>
          <text selectable={false} fg={bad ? t.subtle : t.accent} onMouseDown={save}>{"⏎ save"}</text>
          <text selectable={false} fg={t.muted} onMouseDown={back}>{"esc back"}</text>
        </box>
      </box>
    </>
  );
}
