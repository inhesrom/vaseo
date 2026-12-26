import { useKeyboard, usePaste, useTerminalDimensions } from "@opentui/react";
import { useRef, useState } from "react";
import { useApp, useSession } from "../../stores/context";
import { useTheme } from "../../theme/theme";
import { Field } from "../soft";
import { Overlay, overlayInner } from "./Overlay";

/** The daemon password of one host, typed without showing it and kept on this device. */
export function PasswordModal({ hostId, refused }: { hostId: string; refused: boolean }) {
  const t = useTheme();
  const { ui, runtimes } = useApp();
  const { width } = useTerminalDimensions();
  const label = useSession((s) => s.hosts[hostId]?.config.label ?? "this host");
  const [length, setLength] = useState(0);
  // Not in state: it should not sit in React's tree longer than needed.
  const value = useRef("");
  const set = (v: string) => {
    value.current = v;
    setLength([...v].length);
  };
  usePaste((e) => set(value.current + new TextDecoder().decode(e.bytes).replace(/[\r\n]+/g, "")));
  useKeyboard((k) => {
    if (k.name === "escape") return ui.actions.closeModal();
    if (k.name === "return" || k.name === "enter") {
      const password = value.current;
      if (!password) return;
      set("");
      ui.actions.closeModal();
      return void runtimes.setPassword(hostId, password);
    }
    if (k.name === "backspace") return set(k.ctrl || k.meta ? "" : [...value.current].slice(0, -1).join(""));
    if (k.ctrl && k.name === "u") return set("");
    if (!k.ctrl && !k.meta && k.sequence && k.sequence.length === 1 && k.sequence >= " ") set(value.current + k.sequence);
  });
  const room = overlayInner(56, width) - 6;
  return (
    <Overlay title={`Sign in to ${label}`} width={56} height={9} footer="⏎ connect · esc later">
      <text fg={refused ? t.error : t.muted} wrapMode="word">{refused ? "That password was not accepted. Try again." : "Enter this host's Paseo daemon password. It stays on this device."}</text>
      <box flexGrow={1} />
      <Field>
        <text wrapMode="none">
          <span fg={t.text}>{"•".repeat(Math.min(length, room))}</span>
          <span fg={t.success}>{"▏"}</span>
        </text>
      </Field>
    </Overlay>
  );
}
