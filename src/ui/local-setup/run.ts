/** Setting up Paseo on this machine: which host it is for, and doing it step by step. */
import { localDaemon } from "#platform";
import { isLocalHostUrl, type HostConfig } from "../../config/hosts";
import type { SetupStep } from "../../platform/local-daemon";
import type { AppContextValue } from "../../stores/context";

/** The work, kept outside the dialog so it goes on when that is closed. */
export interface SetupJob {
  /** The step being done; null once it has failed. */
  step: string | null;
  output: string[];
  error: string | null;
}

const LINES = 200;
const CONNECT_MS = 20_000;

/** Whether vaseo can set Paseo up for a host: only on the machine it runs on itself, so never from a browser. */
export const canSetUp = (host: Pick<HostConfig, "url"> | undefined) => !!localDaemon && !!host && isLocalHostUrl(host.url);

/** The command as you would type it. */
export const commandText = ({ argv }: SetupStep) => argv.map((a, i) => (i === 0 ? a.split("/").pop()! : a)).join(" ");

/** Paseo's log lines are JSON, and long; the plain ones say what happened. */
export const plainLines = (output: string[]) => output.filter((l) => l.trim() && !l.startsWith("{") && !/^\s+at /.test(l));
const reasonIn = (output: string[]) => {
  const lines = plainLines(output);
  return (lines.findLast((l) => /error/i.test(l) && !/complete log|npm-debug/i.test(l)) ?? lines.at(-1) ?? "").trim();
};

type Ctx = Pick<AppContextValue, "ui" | "store" | "runtimes">;

/** Leaves the dialog for what it was opened from. */
export function finishSetup({ ui, store }: Ctx, hostId: string) {
  const modal = ui.getState().modal;
  ui.actions.setLocalSetup(null);
  if (modal?.kind === "localSetup") {
    if (modal.back) ui.actions.openModal(modal.back);
    else ui.actions.closeModal();
  }
  ui.actions.toast(`${store.getState().hosts[hostId]?.config.label ?? "This machine"} is connected`, "success");
}

export async function setUp(ctx: Ctx, hostId: string, steps: SetupStep[], connectMs = CONNECT_MS): Promise<void> {
  const { ui, store, runtimes } = ctx;
  if (!localDaemon || ui.getState().localSetup?.step) return;
  const output: string[] = [];
  const show = (step: string | null, error: string | null = null) => ui.actions.setLocalSetup({ step, error, output: output.slice(-LINES) });
  const fail = (error: string) => {
    show(null, error);
    if (ui.getState().modal?.kind !== "localSetup") ui.actions.toast(`Paseo was not set up: ${error}`, "error", 15000);
  };
  for (const step of steps) {
    output.push(`$ ${commandText(step)}`);
    show(step.label);
    try {
      const code = await localDaemon.run(step, (line) => {
        output.push(line);
        show(step.label);
      });
      if (code !== 0) return fail(reasonIn(output.slice(output.lastIndexOf(`$ ${commandText(step)}`) + 1)) || `${commandText(step)} stopped with code ${code}`);
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
  }
  show("Connecting…");
  const connection = () => store.getState().hosts[hostId]?.connection;
  if (connection()?.status !== "connected") runtimes.reconnectHost(hostId);
  const end = Date.now() + connectMs;
  for (;;) {
    const c = connection();
    if (!c) return ui.actions.setLocalSetup(null); // removed meanwhile
    if (c.status === "connected") return finishSetup(ctx, hostId);
    const why = c.status === "disconnected" ? c.error ?? "" : "";
    if (/password/i.test(why)) return fail(`Paseo runs, but wants a password: ${why}. Enter it under Space h h, e.`);
    if (Date.now() > end) return fail(`Paseo runs, but ${store.getState().hosts[hostId]!.config.url} does not answer${why ? ` (${why})` : ""}. Change the address under Space h h, e.`);
    await Bun.sleep(100);
  }
}
