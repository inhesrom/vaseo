import type { ReactNode } from "react";
import { useTheme } from "../theme/theme";

const NONE = { topLeft: " ", topRight: " ", bottomLeft: " ", bottomRight: " ", horizontal: " ", topT: " ", bottomT: " ", leftT: " ", rightT: " ", cross: " " };
/** The coloured bar on the left edge of messages and text fields. */
export const BAR = { ...NONE, vertical: "┃" };

/** A text field: a filled row with a bar that lights up while you type in it. */
export function Field({ active = true, height = 3, children }: { active?: boolean; height?: number; children: ReactNode }) {
  const t = useTheme();
  return (
    <box border={["left"]} customBorderChars={BAR} borderColor={active ? t.accent : t.border} backgroundColor={t.element} height={height} flexShrink={0} paddingTop={height >= 3 ? 1 : 0} paddingLeft={1} paddingRight={1}>
      {children}
    </box>
  );
}
