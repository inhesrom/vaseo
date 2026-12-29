// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { createCliRenderer } from "@opentui/core";
import { createRoot } from "@opentui/react";
import { parseArgs } from "node:util";
import { normalizeHostInput } from "./config/hosts";
import { claimHerdrRightClicks, startHerdrReporter } from "./integrations/herdr";
import { startArchiveCleanup } from "./archive-cleanup";
import { startSync } from "./sync";
import { persistUiState } from "./stores/persist";
import { AppRoot, createAppState } from "./app-root";
import pkg from "../package.json";
import { offerTailscale } from "./tailscale";
import { detectLocalDaemonUrl } from "./config/hosts";

const { values, positionals } = parseArgs({
  options: {
    host: { type: "string" },
    port: { type: "string" },
    tailscale: { type: "string" },
    opaque: { type: "boolean" },
    theme: { type: "string" },
    help: { type: "boolean", short: "h" },
    version: { type: "boolean", short: "v" },
  },
  allowPositionals: true,
});

if (values.version) {
  console.log(`vaseo ${pkg.version}`);
  process.exit(0);
}

if (values.help) {
  console.log(`Usage: vaseo [options]
       vaseo web [--port 8099] [--host <host:port>] [--tailscale <https port>]
       vaseo update

  --host <host:port | ws://…>   also connect to another daemon
  --theme <name>                 start with a theme (e.g. gruvbox-dark, github-dark, tokyo-night)
  --version                      print the version and exit
  --opaque                       paint the theme background instead of keeping the terminal's (translucent) one

vaseo web serves the browser version on this machine only. To reach it from your
tailnet, add --tailscale 8444; it shows the command and asks before changing anything.

vaseo update upgrades this installation to the latest release.

Settings: ~/.config/vaseo/config.json · press , in the app`);
  process.exit(0);
}

if (positionals[0] === "web") {
  const { startWebServer } = await import("./web-server");
  const daemon = values.host ? normalizeHostInput(values.host) : detectLocalDaemonUrl();
  const server = startWebServer({ port: Number(values.port ?? 8099), daemon });
  console.log(`vaseo web: http://127.0.0.1:${server.port}/  (daemon ${daemon})`);
  if (values.tailscale) await offerTailscale(Number(values.tailscale), server.port!);
  await new Promise(() => {});
} else if (positionals[0] === "update" && positionals.length === 1) {
  const { update } = await import("./update");
  process.exit(await update(pkg.version));
} else if (positionals.length) {
  console.error(`Unknown command: ${positionals.join(" ")}. Try: vaseo --help`);
  process.exit(1);
}

const extraHost = values.host ? { id: "cli", label: values.host, url: normalizeHostInput(values.host) } : undefined;
const state = createAppState({
  persist: true,
  extraHost,
  settings: {
    ...(values.opaque || process.env.VASEO_OPAQUE === "1" ? { transparent: false } : {}),
    ...(values.theme ? { theme: values.theme } : {}),
  },
});
state.runtimes.start(extraHost?.id);
const stopPersist = persistUiState(state.ui);
const stopSync = startSync(state);
const stopCleanup = startArchiveCleanup(state);
const stopHerdr = startHerdrReporter(state.store);
claimHerdrRightClicks();

const renderer = await createCliRenderer({ exitOnCtrlC: false, backgroundColor: "transparent" });
renderer.on("destroy", () => {
  stopPersist();
  stopHerdr?.();
  stopSync();
  stopCleanup();
  state.settings.actions.flush();
  void state.runtimes.disposeAll().finally(() => process.exit(0));
});

createRoot(renderer).render(<AppRoot state={state} />);
