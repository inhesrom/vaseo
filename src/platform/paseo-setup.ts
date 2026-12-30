/**
 * Puts Paseo on the machine vaseo runs on, and starts it. Only what Paseo's own instructions say, never
 * as root, and nothing here decides to do it: the dialog shows the commands and asks first.
 */
import { accessSync, constants, existsSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { delimiter, dirname, join } from "node:path";

export interface SetupStep {
  /** While it runs, as in "Installing Paseo…". */
  label: string;
  argv: string[];
}
export interface SetupPlan {
  installed: boolean;
  steps: SetupStep[];
  /** What has to be there first, when vaseo cannot do it. */
  missing?: string;
}
export interface PaseoSetup {
  /** Paseo's own folder, which says where its daemon listens. */
  paseoHome(): string;
  /** What this machine is called, for devices that see it from elsewhere. */
  machineName(): string;
  look(): Promise<SetupPlan>;
  /** Runs one step and returns its exit code; output comes in lines, without colours. */
  run(step: SetupStep, onLine: (line: string) => void): Promise<number>;
}

const PACKAGE = "@getpaseo/cli";
/** What its package.json asks for. */
const NODE = "22.16.0";

/** Where these are often installed, also when the terminal vaseo was started from did not say so. */
const usualPlaces = () => [process.env.PATH, join(homedir(), ".local/bin"), join(homedir(), ".npm-global/bin"), "/opt/homebrew/bin", "/usr/local/bin"].filter(Boolean).join(delimiter);

/** Whether a folder can be written to, or made. */
function writable(dir: string): boolean {
  let at = dir;
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  try {
    accessSync(at, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** `path` is where programs are looked for, and `home` where things go when the system's folders are root's. */
export function paseoSetupAt(path: () => string, home: () => string, paseoHome = () => join(home(), ".paseo")): PaseoSetup {
  const find = (name: string) => Bun.which(name, { PATH: path() });
  const environment = () => ({ ...process.env, PATH: path() });

  async function ask(argv: string[]): Promise<string> {
    try {
      const p = Bun.spawn(argv, { stdin: "ignore", stdout: "pipe", stderr: "ignore", env: environment(), timeout: 10_000 });
      const text = await new Response(p.stdout).text();
      return (await p.exited) === 0 ? text.trim() : "";
    } catch {
      return "";
    }
  }

  async function look(): Promise<SetupPlan> {
    const start = (paseo: string): SetupStep => ({ label: "Starting Paseo…", argv: [paseo, "daemon", "start"] });
    const paseo = find("paseo");
    if (paseo) return { installed: true, steps: [start(paseo)] };
    const [node, npm] = [find("node"), find("npm")];
    const version = node ? (await ask([node, "--version"])).replace(/^v/, "") : "";
    const need = `Paseo needs Node.js ${NODE.replace(/\.0$/, "")} or newer, with npm.`;
    if (!version) return { installed: false, steps: [], missing: `${need} Node.js was not found on this machine.` };
    if (Bun.semver.order(version, NODE) < 0) return { installed: false, steps: [], missing: `${need} This machine has ${version}.` };
    if (!npm) return { installed: false, steps: [], missing: `${need} npm was not found on this machine.` };
    // A system-wide npm folder belongs to root; then it goes where vaseo itself is installed.
    const global = await ask([npm, "config", "get", "prefix"]);
    const own = !!global && writable(join(global, "lib/node_modules")) && writable(join(global, "bin"));
    const prefix = own ? global : join(home(), ".local");
    return {
      installed: false,
      steps: [
        { label: "Installing Paseo…", argv: [npm, "install", "-g", ...(own ? [] : ["--prefix", prefix]), PACKAGE] },
        start(join(prefix, "bin/paseo")),
      ],
    };
  }

  async function run(step: SetupStep, onLine: (line: string) => void): Promise<number> {
    const p = Bun.spawn(step.argv, { stdin: "ignore", stdout: "pipe", stderr: "pipe", cwd: home(), env: environment() });
    let over = false;
    const line = (text: string) => {
      if (!over) onLine(Bun.stripANSI(text));
    };
    const read = async (stream: ReadableStream<Uint8Array>) => {
      const text = new TextDecoder();
      let rest = "";
      for await (const part of stream) {
        const lines = (rest + text.decode(part, { stream: true })).split(/\r?\n|\r/);
        rest = lines.pop()!;
        lines.forEach(line);
      }
      if (rest) line(rest);
    };
    const output = Promise.all([read(p.stdout), read(p.stderr)]);
    const code = await p.exited;
    // What it started may keep the output open; then there is no end to wait for. It is still read, unseen:
    // a daemon whose output nobody takes could stop.
    await Promise.race([output, Bun.sleep(500)]);
    over = true;
    return code;
  }

  return { paseoHome, machineName: () => hostname().split(".")[0] || "this machine", look, run };
}

export const setupHere: PaseoSetup = paseoSetupAt(usualPlaces, homedir, () => process.env.PASEO_HOME || join(homedir(), ".paseo"));
