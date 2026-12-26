import { TextAttributes } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/react";
import type { ReactNode } from "react";
import { useApp } from "../../stores/context";
import { useTheme } from "../../theme/theme";
import { TOUCH } from "../../util/touch";
import { truncate } from "../text";

/** Dims what is behind a dialog; clicking it closes the dialog. */
export function Backdrop() {
  const dims = useTerminalDimensions();
  const { ui } = useApp();
  return <box position="absolute" left={0} top={0} width={dims.width} height={dims.height} zIndex={99} backgroundColor="#00000070" onMouseDown={() => ui.actions.closeModal()} />;
}

/**
 * Centered dialog: a raised panel with a title line, `height - 2` rows of content and a line of
 * hints. It adds padding around those when the screen has room.
 */
export function Overlay(props: { title: string; width?: number; height?: number; footer?: string; children: ReactNode }) {
  const t = useTheme();
  const { ui } = useApp();
  const dims = useTerminalDimensions();
  const width = Math.min(props.width ?? 70, dims.width - (TOUCH ? 2 : 4));
  const base = Math.min(props.height ?? 20, dims.height - (TOUCH ? 0 : 2));
  const spare = Math.min(3, Math.max(0, dims.height - base));
  const [top, gap, bottom] = [spare > 0 ? 1 : 0, spare > 1 ? 1 : 0, spare > 2 ? 1 : 0];
  const height = base + top + gap + bottom;
  return (
    <>
      <Backdrop />
      <box
        position="absolute"
        left={Math.max(0, Math.floor((dims.width - width) / 2))}
        top={Math.max(0, Math.floor((dims.height - height) / 3))}
        width={width}
        height={height}
        zIndex={100}
        backgroundColor={t.raised}
        paddingTop={top}
        paddingBottom={bottom}
        paddingLeft={2}
        paddingRight={2}
        flexDirection="column"
      >
        <box height={1} flexShrink={0} flexDirection="row" justifyContent="space-between">
          <text fg={t.text} attributes={TextAttributes.BOLD} wrapMode="none">{truncate(props.title, width - 10)}</text>
          <box width={5} height={1} alignItems="flex-end" onMouseDown={() => ui.actions.closeModal()}>
            <text fg={t.subtle}>{TOUCH ? "✕" : "esc"}</text>
          </box>
        </box>
        {gap ? <box height={1} flexShrink={0} /> : null}
        <box height={Math.max(1, base - 2)} flexShrink={0} flexDirection="column" overflow="hidden">{props.children}</box>
        <box height={1} flexShrink={0}>
          <text fg={t.subtle} wrapMode="none">{TOUCH || !props.footer ? "" : truncate(props.footer, width - 4)}</text>
        </box>
      </box>
    </>
  );
}

/** Inner width of an Overlay of the given width. */
export const overlayInner = (width: number, termWidth: number) => Math.min(width, termWidth - (TOUCH ? 2 : 4)) - 4;
