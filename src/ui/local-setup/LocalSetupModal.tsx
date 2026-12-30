import { paseoSetup } from "#platform";
import { TextAttributes } from "@opentui/core";
import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import { useEffect, useRef, useState } from "react";
import type { SetupPlan } from "../../platform/paseo-setup";
import { useApp, useSession, useUi } from "../../stores/context";
import type { Modal } from "../../stores/ui";
import { useTheme } from "../../theme/theme";
import { Overlay, overlayInner } from "../modals/Overlay";
import { WorkingLine } from "../motion/Motion";
import { truncate } from "../text";
import { commandText, finishSetup, plainLines, setUp } from "./run";

const WIDTH = 74;
const HEIGHT = 15;

/** Offers to install and start Paseo on this machine: shows the commands, and runs them after a yes. */
export function LocalSetupModal({ hostId, back }: { hostId: string; back?: Modal }) {
  const t = useTheme();
  const app = useApp();
  const { ui } = app;
  const { width } = useTerminalDimensions();
  const inner = overlayInner(WIDTH, width);
  const job = useUi((s) => s.localSetup);
  const connected = useSession((s) => s.hosts[hostId]?.connection.status === "connected");
  const [plan, setPlan] = useState<SetupPlan | null>(null);
  const live = useRef(plan);
  live.current = plan;
  const open = useRef(true);

  const look = () => {
    setPlan(null);
    live.current = null;
    void paseoSetup?.look().then((p) => open.current && setPlan(p), (err: unknown) => open.current && setPlan({ installed: false, steps: [], missing: String(err) }));
  };
  useEffect(() => {
    open.current = true;
    look();
    return () => {
      open.current = false;
    };
  }, []);
  // It was running after all, or somebody else started it.
  useEffect(() => {
    if (connected && !ui.getState().localSetup?.step) finishSetup(app, hostId);
  }, [connected]);

  const leave = () => {
    // What failed was read; what still runs says how it ended.
    if (ui.getState().localSetup?.step) ui.actions.toast("Still setting up Paseo; you will be told when it is ready", "info", 5000);
    else ui.actions.setLocalSetup(null);
    if (back) ui.actions.openModal(back);
    else ui.actions.closeModal();
  };
  const go = () => {
    const now = ui.getState().localSetup;
    if (now?.step) return;
    if (now?.error) {
      // Something may have been put right, or installed, in between.
      ui.actions.setLocalSetup(null);
      return look();
    }
    const p = live.current;
    if (!p) return;
    if (p.missing) return look();
    void setUp(app, hostId, p.steps);
  };
  useKeyboard((k) => {
    if (k.name === "escape") return leave();
    if (k.name === "return" || k.name === "enter") {
      k.preventDefault();
      go();
    }
  });

  const action = job?.step ? null : job?.error || plan?.missing ? "Look again" : plan ? (plan.installed ? "Start Paseo" : "Install and start") : null;
  const output = job ? plainLines(job.output).slice(job.error ? -6 : -9) : [];
  return (
    <Overlay title="Set up Paseo on this machine" width={WIDTH} height={HEIGHT} onClose={leave}
      footer={job?.step ? "esc hides this; the work goes on" : action ? `⏎ ${action.toLowerCase()} · esc ${back ? "back" : "cancel"}` : "esc cancel"}>
      <box flexGrow={1} flexDirection="column" overflow="hidden">
        {job ? (
          <>
            {output.map((l, i) => <text key={i} fg={l.startsWith("$ ") ? t.text : t.muted} wrapMode="none">{truncate(l, inner)}</text>)}
            {job.error ? <text fg={t.error} wrapMode="word" marginTop={1}>{job.error}</text> : null}
          </>
        ) : !plan ? <text fg={t.subtle}>{"Looking for Paseo…"}</text>
          : plan.missing ? (
            <>
              <text fg={t.warning} wrapMode="word">{plan.missing}</text>
              <text fg={t.muted} wrapMode="word" marginTop={1}>{"Install it the way you usually do, then look again. Or install the Paseo desktop app from paseo.sh/download, which brings everything it needs."}</text>
            </>
          ) : (
            <>
              <text fg={t.text} wrapMode="word">{plan.installed ? "Paseo is installed here, but vaseo is not connected to it. This starts it if it does not run yet, and connects:" : "Workspaces on this machine need Paseo, which is not installed here. This installs and starts it:"}</text>
              <box flexDirection="column" marginTop={1} marginBottom={1}>
                {plan.steps.map((s) => <text key={s.label} fg={t.accent} wrapMode="word">{`  ${commandText(s)}`}</text>)}
              </box>
              <text fg={t.muted} wrapMode="word">{`It keeps running after you close vaseo, until the machine restarts.${plan.installed ? "" : " Unless you change that, only this machine can reach it."}`}</text>
            </>
          )}
      </box>
      <box height={2} flexShrink={0} paddingTop={1} flexDirection="row">
        {job?.step ? <WorkingLine label={job.step} /> : action ? (
          <box id="setup-go" backgroundColor={t.accent} paddingLeft={1} paddingRight={1} height={1} flexShrink={0} onMouseDown={(e) => { if (e.button === 0) go(); }}>
            <text fg={t.overlay} attributes={TextAttributes.BOLD}>{action}</text>
          </box>
        ) : null}
      </box>
    </Overlay>
  );
}
