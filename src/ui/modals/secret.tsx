import { usePaste, useKeyboard } from "@opentui/react";
import { useRef, useState } from "react";
import { useTheme } from "../../theme/theme";

/** A password being typed. It is never in React's state, only how long it is. */
export function useSecret(active = true) {
  const [length, setLength] = useState(0);
  const [touched, setTouched] = useState(false);
  const value = useRef("");
  const set = (v: string) => {
    value.current = v;
    setLength([...v].length);
    setTouched(true);
  };
  usePaste((e) => {
    if (active) set(value.current + new TextDecoder().decode(e.bytes).replace(/[\r\n]+/g, ""));
  });
  useKeyboard((k) => {
    if (!active) return;
    if (k.name === "backspace") return set(k.ctrl || k.meta ? "" : [...value.current].slice(0, -1).join(""));
    if (k.ctrl && k.name === "u") return set("");
    if (!k.ctrl && !k.meta && k.sequence && k.sequence.length === 1 && k.sequence >= " ") set(value.current + k.sequence);
  });
  return { value, length, touched, set };
}

/** Dots for what has been typed, and a cursor while it has the keyboard. */
export function SecretText({ length, room, active = true, placeholder = "" }: { length: number; room: number; active?: boolean; placeholder?: string }) {
  const t = useTheme();
  return (
    <text wrapMode="none">
      <span fg={t.text}>{"•".repeat(Math.min(length, room))}</span>
      {active ? <span fg={t.success}>{"▏"}</span> : null}
      {length ? null : <span fg={t.subtle}>{placeholder}</span>}
    </text>
  );
}
