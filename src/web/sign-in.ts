import type { AppContextValue } from "../stores/context";

/**
 * A real password form, so password managers and phone keyboards work. It opens when the
 * active host refuses the connection for want of a (correct) password.
 */
export function mountSignIn(state: AppContextValue, focusTerminal: () => void) {
  const dialog = document.getElementById("sign-in") as HTMLDialogElement;
  const form = dialog.querySelector("form")!;
  const password = dialog.querySelector<HTMLInputElement>("#password")!;
  const user = dialog.querySelector<HTMLInputElement>("#host")!;
  const message = dialog.querySelector<HTMLElement>("#sign-in-message")!;
  let hostId: string | null = null;
  let dismissed = "";
  const words = (error: string) => (/incorrect/i.test(error) ? "That password was not accepted. Try again." : "Enter this host's Paseo daemon password. It stays on this device.");

  const check = () => {
    const s = state.store.getState();
    const host = s.activeHostId ? s.hosts[s.activeHostId] : undefined;
    const c = host?.connection;
    const error = c?.status === "disconnected" ? (c.error ?? "") : "";
    if (!host || !/password/i.test(error)) {
      if (c?.status === "connected") {
        dismissed = "";
        if (dialog.open) dialog.close();
      }
      return;
    }
    if (dialog.open) return void (message.textContent = words(error));
    if (dismissed === `${host.config.id}:${error}`) return;
    hostId = host.config.id;
    user.value = host.config.label;
    message.textContent = words(error);
    password.value = "";
    dialog.showModal();
    password.focus();
  };

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!hostId || !password.value) return;
    const value = password.value;
    password.value = "";
    dialog.close();
    focusTerminal();
    void state.runtimes.setPassword(hostId, value);
  });
  dialog.addEventListener("cancel", () => {
    const s = state.store.getState();
    const c = hostId ? s.hosts[hostId]?.connection : undefined;
    dismissed = `${hostId}:${c?.status === "disconnected" ? (c.error ?? "") : ""}`;
  });
  state.store.subscribe(check);
  check();
}
