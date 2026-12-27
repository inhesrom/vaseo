import { realpathSync } from "node:fs";
import { basename, dirname } from "node:path";
import installer from "../install.sh" with { type: "text" };

/**
 * Runs the embedded install.sh, which owns the token, download and checksum handling. The script goes
 * in on stdin and values as separate arguments, so nothing is ever spliced into shell code.
 */
const runInstaller = (args: string[], stdout: "inherit" | "pipe") =>
  Bun.spawn(["sh", "-s", "--", ...args], { stdin: new Blob([installer]), stdout, stderr: "inherit" });

/** The prefix of an installed binary (<prefix>/bin/vaseo, through symlinks), or null when run by bun or from elsewhere. */
export function installedPrefix(execPath: string): string | null {
  const bin = realpathSync(execPath);
  const dir = dirname(bin);
  return basename(bin) === "vaseo" && basename(dir) === "bin" ? dirname(dir) : null;
}

/** Upgrades the installation that is running to the latest release. Returns the exit code. */
export async function update(current: string, execPath = process.execPath): Promise<number> {
  const prefix = installedPrefix(execPath);
  if (!prefix) {
    console.error(`Not updated: this vaseo is not an installed one (<prefix>/bin/vaseo) but runs from ${execPath}.
From source, use git pull and bun install. To install a release, see "Install it" in the README.`);
    return 1;
  }

  const lookup = runInstaller(["--print-latest"], "pipe");
  const latest = (await new Response(lookup.stdout).text()).trim();
  const found = (await lookup.exited) === 0;
  if (!found || !/^\d+\.\d+\.\d+(-[\w.-]+)?$/.test(latest)) {
    console.error(`Not updated: ${found ? `"${latest}" is not a version vaseo understands` : "the latest version is unknown"}. You still have vaseo ${current}.`);
    return 1;
  }

  const order = Bun.semver.order(current, latest);
  if (order >= 0) {
    console.log(order ? `vaseo ${current} is newer than the latest release (${latest}); left as it is.` : `vaseo ${current} is already the latest version.`);
    return 0;
  }

  console.log(`Updating vaseo ${current} -> ${latest}`);
  if ((await runInstaller(["--prefix", prefix, "--version", latest], "inherit").exited) !== 0) {
    console.error(`Not updated. You still have vaseo ${current}.`);
    return 1;
  }
  console.log("Restart vaseo to use it, and vaseo web too if you run that.");
  return 0;
}
