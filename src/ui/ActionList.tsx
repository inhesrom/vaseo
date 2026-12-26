import { TextAttributes } from "@opentui/core";
import { useTheme } from "../theme/theme";
import { TOUCH } from "../util/touch";
import { padEnd } from "./text";

export interface Action {
  /** Command to run. */
  id: string;
  key: string;
  title: string;
}

/** Things to do here, each with its key; a click does the same. */
export function ActionList({ actions, inline, live = true, onRun }: {
  actions: Action[];
  /** All on one line, where there is little height. */
  inline?: boolean;
  /** The keys work now: this pane has the focus. */
  live?: boolean;
  onRun: (id: string) => void;
}) {
  const t = useTheme();
  const keyW = inline ? 0 : Math.max(0, ...actions.map((a) => [...a.key].length)) + 2;
  return (
    <box flexDirection={inline ? "row" : "column"} flexShrink={0} overflow="hidden">
      {actions.map((a) => (
        <box key={a.id} id={`action-${a.id}`} height={TOUCH ? 2 : 1} flexShrink={0} onMouseDown={(e) => { if (e.button === 0) onRun(a.id); }}>
          <text wrapMode="none">
            {TOUCH ? <span fg={t.accent}>{"› "}</span> : <span fg={live ? t.accent : t.subtle} attributes={TextAttributes.BOLD}>{` ${padEnd(a.key, keyW)}`}</span>}
            <span fg={t.text}>{`${inline ? " " : ""}${a.title}${inline ? "  " : ""}`}</span>
          </text>
        </box>
      ))}
    </box>
  );
}
