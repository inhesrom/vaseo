import { existsSync } from "node:fs";
import { createInterface } from "node:readline/promises";

const MAC_APP = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";

/** Shows how to publish the web client to the tailnet, and does it only after a yes. */
export async function offerTailscale(httpsPort: number, port: number): Promise<void> {
  const bin = Bun.which("tailscale") ?? (existsSync(MAC_APP) ? MAC_APP : null);
  const args = ["serve", "--bg", `--https=${httpsPort}`, `http://127.0.0.1:${port}`];
  if (!Number.isInteger(httpsPort) || httpsPort < 1 || httpsPort > 65535) return console.error("--tailscale needs a port, for example --tailscale 8444");
  if (!bin) return console.error(`Tailscale is not installed here. Once it is: tailscale ${args.join(" ")}`);
  console.log(`\nThis publishes vaseo to your tailnet only, not to the internet:\n  tailscale ${args.join(" ")}\nUndo it with:\n  tailscale serve --https=${httpsPort} off\n`);
  if (!process.stdin.isTTY) return console.log("Not run: there is no terminal to ask in.");
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await ask.question("Run it now? [y/N] ");
  ask.close();
  if (!/^y(es)?$/i.test(answer.trim())) return console.log("Left as it is.");
  const p = Bun.spawn([bin, ...args], { stdout: "inherit", stderr: "inherit" });
  if ((await p.exited) !== 0) console.error("Tailscale refused; nothing is published.");
}
