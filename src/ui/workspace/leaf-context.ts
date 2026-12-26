import { createContext, useContext } from "react";
import { useApp, useUi } from "../../stores/context";
import { layoutOf, type UiState } from "../../stores/ui";

/** Which split a view is drawn in. Null outside splits (tests render views on their own). */
export const LeafContext = createContext<{ key: string; leafId: string } | null>(null);

const isFocused = (s: UiState, leaf: { key: string; leafId: string } | null) => !leaf || layoutOf(s, leaf.key).focus === leaf.leafId;

/** Whether this view's split has the focus, for drawing. */
export function useLeafFocused(): boolean {
  const leaf = useContext(LeafContext);
  return useUi((s) => isFocused(s, leaf));
}

/** The same, read live: keys can arrive faster than React re-renders. */
export function useLeafIsFocused(): () => boolean {
  const leaf = useContext(LeafContext);
  const { ui } = useApp();
  return () => isFocused(ui.getState(), leaf);
}

/** Moves the focus to this view's split, for mouse handlers. */
export function useFocusLeaf(): () => void {
  const leaf = useContext(LeafContext);
  const { ui } = useApp();
  return () => {
    if (leaf && !isFocused(ui.getState(), leaf)) ui.actions.updateLayout((l) => (l.focus === leaf.leafId ? l : { ...l, focus: leaf.leafId }), leaf.key);
  };
}
