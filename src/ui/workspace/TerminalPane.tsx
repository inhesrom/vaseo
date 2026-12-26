import { EmbeddedTerminalRenderable } from "@opentui/core";
import { extend } from "@opentui/react";
import { useEffect, useRef, useState } from "react";
import type { HostRuntime } from "../../paseo/host-runtime";
import { useApp, useUi } from "../../stores/context";
import { useTheme } from "../../theme/theme";
import { useFocusLeaf, useLeafFocused } from "./leaf-context";

declare module "@opentui/react" {
  interface OpenTUIComponents {
    "workspace-terminal": typeof EmbeddedTerminalRenderable;
  }
}
extend({ "workspace-terminal": EmbeddedTerminalRenderable });

/** One terminal on the daemon. Paseo and other clients can have the same one open. */
export function TerminalPane({ hostId, terminalId, width, height }: { hostId: string; terminalId: string; width: number; height: number }) {
  const { ui, runtimes } = useApp();
  const t = useTheme();
  const mine = useLeafFocused();
  const focusLeaf = useFocusLeaf();
  const focused = useUi((s) => s.focus === "terminal" && !s.modal) && mine;
  const view = useRef<EmbeddedTerminalRenderable>(null);
  const shell = useRef<Awaited<ReturnType<HostRuntime["attachTerminal"]>>>(null);
  const replaying = useRef(false);
  const [status, setStatus] = useState("Opening terminal…");
  const cols = Math.max(1, width);
  const rows = Math.max(1, height);
  const size = useRef({ cols, rows });
  size.current = { cols, rows };

  useEffect(() => {
    const runtime = runtimes.get(hostId);
    if (!runtime) return setStatus("This host is not connected.");
    const controller = new AbortController();
    const { signal } = controller;
    let ended = false;
    const end = (error?: string) => {
      if (signal.aborted) return;
      ended = true;
      shell.current = null;
      setStatus(error ? `Terminal stopped: ${error}` : "This terminal has ended.");
    };
    setStatus("Opening terminal…");
    void runtime
      .attachTerminal(terminalId, size.current, (event) => {
        if (signal.aborted) return;
        if (event.type === "output") view.current?.write(event.data);
        else if (event.replay.type === "begin") {
          replaying.current = true;
          view.current?.write("\x1bc");
        } else if (event.replay.type === "data") view.current?.write(event.replay.data);
        else replaying.current = false;
      }, end, signal)
      .then((session) => {
        if (signal.aborted || ended) return;
        shell.current = session;
        session.resize(size.current.cols, size.current.rows);
        setStatus("");
      })
      .catch((err: unknown) => end(err instanceof Error ? err.message : String(err)));
    return () => {
      shell.current = null;
      controller.abort();
    };
  }, [hostId, terminalId, runtimes]);

  useEffect(() => {
    const terminal = view.current;
    if (focused && !status) {
      terminal?.focus();
      // Another client may have resized it since: using it here takes the size back.
      shell.current?.resize(size.current.cols, size.current.rows, "claim");
    } else terminal?.blur();
    return () => terminal?.blur();
  }, [focused, status]);

  return (
    <box width={width} height={height} flexShrink={0} overflow="hidden" onMouseDown={() => {
      focusLeaf();
      ui.actions.setFocus("terminal");
    }}>
      <workspace-terminal ref={view} width={cols} height={rows}
        onTerminalResize={(c, r) => shell.current?.resize(c, r)}
        onData={(data, source) => {
          if (source === "response" && replaying.current) return;
          shell.current?.write(new TextDecoder().decode(data));
        }} />
      {status ? (
        <box position="absolute" left={0} top={0} width={cols} height={rows} backgroundColor={t.bg}>
          <text fg={t.muted} wrapMode="word">{status}</text>
        </box>
      ) : null}
    </box>
  );
}
