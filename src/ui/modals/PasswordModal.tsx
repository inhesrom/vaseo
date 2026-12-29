import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import { useApp, useSession } from "../../stores/context";
import { useTheme } from "../../theme/theme";
import { Field } from "../soft";
import { Overlay, overlayInner } from "./Overlay";
import { SecretText, useSecret } from "./secret";

/** The daemon password of one host, typed without showing it and kept on this device. */
export function PasswordModal({ hostId, refused }: { hostId: string; refused: boolean }) {
  const t = useTheme();
  const { ui, runtimes } = useApp();
  const { width } = useTerminalDimensions();
  const label = useSession((s) => s.hosts[hostId]?.config.label ?? "this host");
  const { value, length, set } = useSecret();
  useKeyboard((k) => {
    if (k.name === "escape") return ui.actions.closeModal();
    if (k.name === "return" || k.name === "enter") {
      const password = value.current;
      if (!password) return;
      set("");
      ui.actions.closeModal();
      return void runtimes.setPassword(hostId, password);
    }
  });
  const room = overlayInner(56, width) - 6;
  return (
    <Overlay title={`Sign in to ${label}`} width={56} height={9} footer="⏎ connect · esc later">
      <text fg={refused ? t.error : t.muted} wrapMode="word">{refused ? "That password was not accepted. Try again." : "Enter this host's Paseo daemon password. It stays on this device."}</text>
      <box flexGrow={1} />
      <Field>
        <SecretText length={length} room={room} />
      </Field>
    </Overlay>
  );
}
