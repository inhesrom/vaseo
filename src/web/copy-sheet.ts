import type { AppContextValue } from "../stores/context";

/** Shows a message as ordinary text, so a phone can select part of it or copy all of it. */
export function mountCopySheet(state: AppContextValue) {
  const dialog = document.getElementById("copy") as HTMLDialogElement;
  const text = dialog.querySelector<HTMLElement>("#copy-text")!;
  const all = dialog.querySelector<HTMLButtonElement>("#copy-all")!;
  state.ui.subscribe(() => {
    const modal = state.ui.getState().modal;
    if (modal?.kind === "text" && !dialog.open) {
      text.textContent = modal.text;
      all.textContent = "Copy all";
      dialog.showModal();
      text.scrollTop = 0;
    }
  });
  const close = () => dialog.close();
  dialog.addEventListener("close", () => {
    if (state.ui.getState().modal?.kind === "text") state.ui.actions.closeModal();
  });
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) close();
  });
  dialog.querySelector("#copy-close")!.addEventListener("click", close);
  // Straight from the tap: Safari only allows copying then.
  all.addEventListener("click", () => {
    navigator.clipboard.writeText(text.textContent ?? "").then(close, () => {
      all.textContent = "Select the text to copy it";
      getSelection()?.selectAllChildren(text);
    });
  });
}
