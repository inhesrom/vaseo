/** Setting up Paseo on this machine: which host it is for, and doing it step by step. */
import { paseoSetup } from "#platform";
import type { SetupStep } from "../../platform/paseo-setup";
import type { AppContextValue } from "../../stores/context";
import { sameAddress, savedHosts, thisMachine } from "./this-machine";

/** The work, kept outside the dialog so it goes on when that is closed. */
export interface SetupJob {
  /** The step being done; null once it has failed. */
  step: string | null;
  output: string[];
  error: string | null;
}

const LINES = 200;
const CONNECT_MS = 20_000;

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
  if (!paseoSetup || ui.getState().localSetup?.step) return;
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
      const code = await paseoSetup.run(step, (line) => {
        output.push(line);
        show(step.label);
      });
      if (code !== 0) return fail(reasonIn(output.slice(output.lastIndexOf(`$ ${commandText(step)}`) + 1)) || `${commandText(step)} stopped with code ${code}`);
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
  }
  show("Connecting…");
  // Now that it runs, it says where. That may be a host that is saved already.
  const here = thisMachine(savedHosts(store.getState()))!;
  const { id } = here;
  const draft = ui.getState().newWorkspace;
  if (id !== hostId && draft?.form.hostId === hostId) ui.actions.updateNewWorkspace({ form: { ...draft.form, hostId: id } });
  const connection = () => store.getState().hosts[id]?.connection;
  if (!here.saved) runtimes.addHost({ id, label: here.label, url: here.url });
  else if (connection()?.status !== "connected") {
    if (sameAddress(here.saved.url, here.url)) runtimes.reconnectHost(id);
    else runtimes.editHost(id, { ...here.saved, url: here.url });
  }
  const end = Date.now() + connectMs;
  for (;;) {
    const c = connection();
    if (!c) return ui.actions.setLocalSetup(null); // removed meanwhile
    if (c.status === "connected") return finishSetup(ctx, id);
    const why = c.status === "disconnected" ? c.error ?? "" : "";
    if (/password/i.test(why)) {
      const { modal } = ui.getState();
      if (modal?.kind !== "localSetup") return fail(`${here.label} runs, but wants its password. Enter it under Space h h, e.`);
      ui.actions.setLocalSetup(null);
      return ui.actions.openModal({ kind: "password", hostId: id, refused: /incorrect/i.test(why), back: modal.back });
    }
    if (Date.now() > end) return fail(`Paseo runs, but ${store.getState().hosts[id]!.config.url} does not answer${why ? ` (${why})` : ""}. Change the address under Space h h, e.`);
    await new Promise((r) => setTimeout(r, 100));
  }
}
