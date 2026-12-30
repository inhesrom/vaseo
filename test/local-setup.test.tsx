import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testRender } from "@opentui/react/test-utils";
import { AppRoot, createAppState } from "../src/app-root";
import { localDaemonAt, paseoHere } from "../src/platform/local-daemon";
import { commandText, setUp } from "../src/ui/local-setup/run";

const real = { ...paseoHere };
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  Object.assign(paseoHere, real);
  for (const c of cleanups.splice(0).reverse()) await c();
});

/** A machine with only the programs given, as shell scripts. Nothing real is found or run. */
function machine(programs: Record<string, string>, opts: { rootOwned?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "vaseo-setup-"));
  cleanups.push(() => {
    chmodSync(join(dir, "global"), 0o755);
    rmSync(dir, { recursive: true, force: true });
  });
  for (const d of ["bin", "home", "global"]) mkdirSync(join(dir, d));
  const program = (name: string, body: string) => {
    writeFileSync(join(dir, "bin", name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(dir, "bin", name), 0o755);
  };
  for (const [name, body] of Object.entries(programs)) program(name, body.replaceAll("$DIR", dir));
  if (opts.rootOwned) chmodSync(join(dir, "global"), 0o555);
  const log = () => {
    try {
      return readFileSync(join(dir, "log"), "utf8").trim().split("\n");
    } catch {
      return [];
    }
  };
  const daemon = localDaemonAt(() => join(dir, "bin"), () => join(dir, "home"));
  Object.assign(paseoHere, daemon);
  return { dir, log, daemon, program };
}
const node = "echo v24.1.0";
const paseo = 'echo "paseo $*" >> $DIR/log; echo "Started: PID 1"';
/** Installs a paseo that works, where it was told to. */
const npm = `if [ "$1" = config ]; then echo $DIR/global; exit; fi
echo "npm $*" >> $DIR/log
to=$DIR/global; [ "$3" = --prefix ] && to=$4
/bin/mkdir -p $to/bin
printf '#!/bin/sh\\necho "paseo $*" >> $DIR/log\\n' > $to/bin/paseo
/bin/chmod +x $to/bin/paseo
echo "added 1 package"`;
const texts = async (m: ReturnType<typeof machine>) => (await m.daemon.look()).steps.map(commandText);

test("what there is to do depends on what is installed", async () => {
  expect(await texts(machine({ paseo, node, npm }))).toEqual(["paseo daemon start"]);
  expect(await texts(machine({ node, npm }))).toEqual(["npm install -g @getpaseo/cli", "paseo daemon start"]);
  expect((await machine({}).daemon.look()).missing).toContain("Node.js was not found");
  expect((await machine({ node: "echo v20.9.0", npm }).daemon.look()).missing).toContain("This machine has 20.9.0");
  expect((await machine({ node }).daemon.look()).missing).toContain("npm was not found");
});

test.skipIf(process.getuid?.() === 0)("without write access to npm's own folder it goes under the home folder, never through sudo", async () => {
  const m = machine({ node, npm }, { rootOwned: true });
  const { steps } = await m.daemon.look();
  expect(steps.map((s) => s.argv.slice(1))).toEqual([["install", "-g", "--prefix", join(m.dir, "home/.local"), "@getpaseo/cli"], ["daemon", "start"]]);
  expect(steps[1]!.argv[0]).toBe(join(m.dir, "home/.local/bin/paseo"));
});

test("a daemon that keeps the output open does not hold it up", async () => {
  const m = machine({ paseo: "echo ready; /bin/sleep 4 &" });
  const lines: string[] = [];
  const began = Date.now();
  expect(await m.daemon.run((await m.daemon.look()).steps[0]!, (l) => lines.push(l))).toBe(0);
  expect(lines).toEqual(["ready"]);
  expect(Date.now() - began).toBeLessThan(3000);
});

/** The app, where only another host answers. */
async function mount(hosts: { id: string; label: string; url: string }[]) {
  const state = createAppState({ hostsFile: { defaultHostId: hosts[0]!.id, hosts } });
  const { store, ui, runtimes } = state;
  const redialled: string[] = [];
  let answers = true;
  runtimes.addHost = (h) => store.actions.addHost(h);
  runtimes.reconnectHost = (id) => {
    redialled.push(id);
    store.actions.setConnection(id, answers ? { status: "connected" } : { status: "disconnected", error: "Incorrect password" });
  };
  runtimes.get = () => undefined;
  for (const h of hosts) {
    store.actions.addHost(h);
    store.actions.setConnection(h.id, h.id === "local" ? { status: "disconnected", error: "connection refused" } : { status: "connected" });
    store.actions.setProjects(h.id, []);
    store.actions.setWorkspaces(h.id, []);
  }
  const t = await testRender(<AppRoot state={state} onQuit={() => {}} />, { width: 110, height: 40 });
  cleanups.push(() => t.renderer.destroy());
  const settle = async (ms = 40) => {
    await Bun.sleep(ms);
    await t.renderOnce();
  };
  const until = async (what: () => boolean) => {
    for (let i = 0; i < 100 && !what(); i++) await settle(30);
    expect(what()).toBe(true);
  };
  const press = async (...keys: string[]) => {
    for (const k of keys) {
      if (k === "Enter") t.mockInput.pressEnter();
      else if (k === "Esc") { t.mockInput.pressEscape(); await Bun.sleep(60); }
      else if (k === "up" || k === "down") t.mockInput.pressArrow(k);
      else await t.mockInput.typeText(k);
      await settle();
    }
  };
  await settle();
  const frame = () => t.captureCharFrame();
  return { state, ui, store, press, settle, until, redialled, frame, modal: () => ui.getState().modal?.kind, refuse: () => { answers = false; } };
}
const ryzen = { id: "ryzen", label: "mini-ryzen", url: "ws://10.0.0.2:6767/ws" };
const local = { id: "local", label: "local", url: "ws://127.0.0.1:6767/ws" };

test("the Hosts screen installs and starts Paseo here, but only after a yes", async () => {
  const m = machine({ node, npm });
  const c = await mount([ryzen, local]);
  c.ui.actions.openModal({ kind: "hosts" });
  await c.settle();
  expect(c.frame()).toContain("Set up Paseo on this machine…");
  await c.press("down", "down", "Enter");
  await c.until(() => c.frame().includes("npm install -g @getpaseo/cli"));
  expect(c.frame()).toContain("Install and start");
  expect(m.log()).toEqual([]);
  await c.press("Enter");
  await c.until(() => c.modal() === "hosts");
  expect(m.log()).toEqual(["npm install -g @getpaseo/cli", "paseo daemon start"]);
  expect(c.redialled).toEqual(["local"]);
  expect(c.frame()).toContain("local is connected");
  expect(c.frame()).not.toContain("Set up Paseo on this machine…");
});

test("without a host for this machine it is added first; Esc runs nothing", async () => {
  const m = machine({ paseo });
  const c = await mount([ryzen]);
  c.ui.actions.openModal({ kind: "hosts" });
  await c.settle();
  await c.press("down", "Enter");
  await c.until(() => c.frame().includes("Start Paseo"));
  expect(c.store.getState().hostOrder).toEqual(["ryzen", "local"]);
  await c.press("Esc");
  expect([c.modal(), m.log()]).toEqual(["hosts", []]);
});

test("a failure says why, and looking again offers what is left to do", async () => {
  const m = machine({ node, npm: 'if [ "$1" = config ]; then echo $DIR/global; exit; fi; echo "npm ERR! network unreachable" >&2; exit 1' });
  const c = await mount([ryzen, local]);
  c.ui.actions.openModal({ kind: "localSetup", hostId: "local" });
  await c.until(() => c.frame().includes("Install and start"));
  await c.press("Enter");
  await c.until(() => c.ui.getState().localSetup?.error === "npm ERR! network unreachable");
  await c.settle();
  expect(c.frame()).toContain("Look again");
  expect(c.redialled).toEqual([]);
  m.program("paseo", paseo.replaceAll("$DIR", m.dir));
  await c.press("Enter");
  await c.until(() => c.frame().includes("Start Paseo"));
});

test("a daemon that wants a password says so", async () => {
  machine({ paseo });
  const c = await mount([ryzen, local]);
  c.refuse();
  c.ui.actions.openModal({ kind: "localSetup", hostId: "local" });
  await c.until(() => c.frame().includes("Start Paseo"));
  await c.press("Enter");
  await c.until(() => !!c.ui.getState().localSetup?.error);
  expect(c.ui.getState().localSetup!.error).toContain("wants a password");
});

test("closing the dialog lets the work go on, and it is not started twice", async () => {
  const m = machine({ paseo: 'echo "paseo $*" >> $DIR/log; /bin/sleep 0.4' });
  const c = await mount([ryzen, local]);
  c.ui.actions.openModal({ kind: "localSetup", hostId: "local" });
  await c.until(() => c.frame().includes("Start Paseo"));
  await c.press("Enter");
  await c.until(() => m.log().length === 1);
  await c.press("Esc");
  expect(c.modal()).toBeUndefined();
  await setUp(c.state, "local", (await m.daemon.look()).steps);
  await c.until(() => c.redialled.length === 1);
  expect(m.log()).toEqual(["paseo daemon start"]);
});

test("New workspace leads there from a folder on this machine, and back", async () => {
  machine({ paseo });
  const c = await mount([ryzen, local]);
  c.ui.actions.setFocus("sidebar");
  await c.press("A", "down");
  expect(c.frame()).toContain("which vaseo can set up for you");
  await c.press("Enter");
  await c.until(() => c.frame().includes("Start Paseo"));
  await c.press("Enter");
  await c.until(() => c.modal() === "newWorkspace");
  await c.settle();
  expect(c.frame()).toMatch(/Host +local/);
  expect(c.frame()).toContain("⏎ add");
});
