import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testRender } from "@opentui/react/test-utils";
import { AppRoot, createAppState } from "../src/app-root";
import { paseoSetupAt, setupHere } from "../src/platform/paseo-setup";
import { isLocalHostUrl, runningDaemonUrl } from "../src/config/hosts";
import { commandText, setUp } from "../src/ui/local-setup/run";
import { thisMachine } from "../src/ui/local-setup/this-machine";

const real = { ...setupHere };
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  Object.assign(setupHere, real);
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
  const daemon = paseoSetupAt(() => join(dir, "bin"), () => join(dir, "home"));
  Object.assign(setupHere, daemon);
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
  const dial = (id: string) => {
    redialled.push(id);
    store.actions.setConnection(id, answers ? { status: "connected" } : { status: "disconnected", error: "Incorrect password" });
  };
  runtimes.addHost = (h) => {
    store.actions.addHost(h);
    dial(h.id);
  };
  runtimes.editHost = (id, change) => {
    store.actions.setHostConfig(id, { ...store.getState().hosts[id]!.config, ...change });
    dial(id);
  };
  runtimes.reconnectHost = dial;
  runtimes.setPassword = (id) => {
    answers = true;
    dial(id);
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
      else if (["up", "down", "right"].includes(k)) t.mockInput.pressArrow(k as "up");
      else if (k === "^s") t.mockInput.pressKey("s", { ctrl: true });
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

test("without a host for this machine one is saved only once Paseo runs; Esc changes nothing", async () => {
  const m = machine({ paseo });
  const c = await mount([ryzen]);
  c.ui.actions.openModal({ kind: "hosts" });
  await c.settle();
  await c.press("down", "Enter");
  await c.until(() => c.frame().includes("Start Paseo"));
  await c.press("Esc");
  expect([c.modal(), m.log(), c.store.getState().hostOrder]).toEqual(["hosts", [], ["ryzen"]]);
  await c.press("down", "Enter");
  await c.until(() => c.frame().includes("Start Paseo"));
  await c.press("Enter");
  await c.until(() => c.modal() === "hosts" && c.store.getState().hostOrder.length === 2);
  // Not with the id "local", which would take over the synced settings.
  expect(c.store.getState().hosts["this-machine"]!.config).toEqual({ id: "this-machine", label: "local", url: "ws://127.0.0.1:6767/ws" });
});

test("a host that is called local but is elsewhere now is left alone", async () => {
  machine({ paseo });
  const moved = { ...local, url: "ws://10.0.0.9:6767/ws", password: "s3cret" };
  const c = await mount([moved]);
  c.ui.actions.openModal({ kind: "localSetup", hostId: "this-machine" });
  await c.until(() => c.frame().includes("Start Paseo"));
  await c.press("Enter");
  await c.until(() => c.store.getState().hostOrder.length === 2);
  expect(c.store.getState().hosts.local!.config).toEqual(moved);
  expect(c.store.getState().hosts["this-machine"]!.config.label).toBe("this machine");
});

test("the daemon's own word on where it listens counts, not the usual port", async () => {
  machine({ paseo: `/bin/mkdir -p $DIR/home/.paseo; echo '{"listen":"127.0.0.1:7001"}' > $DIR/home/.paseo/paseo.pid` });
  const c = await mount([ryzen, local]);
  c.ui.actions.openModal({ kind: "localSetup", hostId: "local" });
  await c.until(() => c.frame().includes("Start Paseo"));
  await c.press("Enter");
  await c.until(() => c.modal() === undefined);
  expect(c.store.getState().hosts.local!.config.url).toBe("ws://127.0.0.1:7001/ws");
});

test("an address on the same port but another network is taken over too", async () => {
  machine({ paseo: `/bin/mkdir -p $DIR/home/.paseo; echo '{"listen":"100.64.0.5:6767"}' > $DIR/home/.paseo/paseo.pid` });
  const c = await mount([ryzen, local]);
  c.ui.actions.openModal({ kind: "localSetup", hostId: "local" });
  await c.until(() => c.frame().includes("Start Paseo"));
  await c.press("Enter");
  await c.until(() => c.modal() === undefined);
  expect(c.store.getState().hosts.local!.config.url).toBe("ws://100.64.0.5:6767/ws");
});

test("setup that finds a host saved already goes on with that one, also in an open form", async () => {
  machine({ paseo: `/bin/sleep 0.4; /bin/mkdir -p $DIR/home/.paseo; echo '{"listen":"100.64.0.5:6767"}' > $DIR/home/.paseo/paseo.pid` });
  const c = await mount([ryzen, { id: "mine", label: "mine", url: "ws://100.64.0.5:6767/ws" }]);
  c.store.actions.setConnection("mine", { status: "disconnected", error: "timeout" });
  c.ui.actions.setFocus("sidebar");
  await c.press("A", "up");
  expect(c.frame()).toMatch(/Host +local/);
  await c.press("Enter");
  await c.until(() => c.frame().includes("Start Paseo"));
  await c.press("Enter", "Esc");
  expect(c.modal()).toBe("newWorkspace");
  await c.until(() => c.store.getState().hosts.mine!.connection.status === "connected");
  await c.settle();
  expect(c.frame()).toMatch(/Host +mine/);
  expect(c.frame()).toContain("⏎ add");
  expect(c.store.getState().hostOrder).toEqual(["ryzen", "mine"]);
});

test("which host is this machine", () => {
  const m = machine({});
  const host = (id: string, url: string) => ({ id, label: id, url });
  const which = (...hosts: ReturnType<typeof host>[]) => thisMachine(hosts)!.saved?.id ?? null;
  expect(which(ryzen)).toBeNull();
  expect(which(host("box", "ws://localhost:6767/ws"))).toBe("box");
  // A tunnel to another machine.
  expect(which(host("tunnel", "ws://127.0.0.1:7000/ws"))).toBeNull();
  expect(which(host("tunnel", "ws://127.0.0.1:7000/ws"), local)).toBe("local");
  // The default host, made into a tunnel.
  expect(which({ ...local, url: "ws://127.0.0.1:7000/ws" })).toBeNull();
  const pid = (listen: string) => {
    mkdirSync(join(m.dir, "home/.paseo"), { recursive: true });
    writeFileSync(join(m.dir, "home/.paseo/paseo.pid"), JSON.stringify({ listen }));
  };
  pid("100.64.0.5:6767");
  expect(which(ryzen, host("mine", "ws://100.64.0.5:6767/ws"))).toBe("mine");
  // Only reachable from outside: other devices get this host too, so it is not called "local" there.
  expect(which(host("tunnel", "ws://127.0.0.1:6767/ws"))).toBeNull();
  expect(which(local)).toBe("local");
  expect(thisMachine([ryzen])!.label).toBe(m.daemon.machineName());
  expect(m.daemon.machineName()).not.toBe("local");
  pid("0.0.0.0:7002");
  expect(runningDaemonUrl(join(m.dir, "home/.paseo"))).toBe("ws://127.0.0.1:7002/ws");
  expect(which(host("tunnel", "ws://127.0.0.1:7002/ws"))).toBe("tunnel");
  expect(isLocalHostUrl("ws://0.0.0.0:6767/ws")).toBe(true);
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

test("a daemon that wants a password asks for it, and goes back", async () => {
  machine({ paseo });
  const c = await mount([ryzen, local]);
  c.refuse();
  c.ui.actions.openModal({ kind: "localSetup", hostId: "local", back: { kind: "hosts" } });
  await c.until(() => c.frame().includes("Start Paseo"));
  await c.press("Enter");
  await c.until(() => c.modal() === "password");
  await c.press("pw", "Enter");
  expect([c.modal(), c.store.getState().hosts.local!.connection.status]).toEqual(["hosts", "connected"]);
});

test("a host that runs but refuses the password, or is still being tried, is not offered to be set up", async () => {
  machine({ paseo });
  const c = await mount([ryzen, local]);
  c.store.actions.setConnection("local", { status: "disconnected", error: "Password required" });
  c.ui.actions.openModal({ kind: "hosts" });
  await c.settle();
  expect(c.frame()).not.toContain("Set up Paseo on this machine");
  c.store.actions.setConnection("local", { status: "connecting", attempt: 1 });
  await c.settle();
  expect(c.frame()).not.toContain("Set up Paseo on this machine");
  c.store.actions.setConnection("local", { status: "disconnected", error: "Password required" });
  c.ui.actions.closeModal();
  c.ui.actions.setFocus("sidebar");
  await c.settle();
  await c.press("A", "down");
  expect(c.frame()).toContain("local wants its Paseo password");
  await c.press("Enter");
  expect(c.modal()).toBe("password");
  await c.press("Esc");
  expect(c.modal()).toBe("newWorkspace");
});

test("output that comes after a step ended does not bring it back", async () => {
  const m = machine({ paseo: "echo ready; (/bin/sleep 0.9; echo late) &" });
  const lines: string[] = [];
  await m.daemon.run((await m.daemon.look()).steps[0]!, (l) => lines.push(l));
  await Bun.sleep(700);
  expect(lines).toEqual(["ready"]);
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

test("with only a remote host saved, New workspace still offers this machine", async () => {
  machine({ paseo });
  const c = await mount([ryzen]);
  c.store.actions.setProjects("ryzen", [{ projectId: "dev", projectKey: "remote:github.com/me/dev-config", projectDisplayName: "dev-config", projectRootPath: "/home/me/dev-config", projectKind: "git" }] as never);
  c.store.actions.setWorkspaces("ryzen", [{ id: "w", projectId: "dev", title: "w", workspaceDirectory: "/home/me/dev-config" }] as never);
  c.ui.actions.selectWorkspace("ryzen", "w");
  c.ui.actions.setFocus("sidebar");
  await c.press("N", "down");
  expect(c.frame()).toMatch(/Host +‹ mini-ryzen/);
  await c.press("right");
  expect(c.frame()).toMatch(/Host +‹ local/);
  expect(c.frame()).toContain("Set up Paseo…");
  expect(c.store.getState().hostOrder).toEqual(["ryzen"]);
  c.ui.actions.updateNewWorkspace({ form: { ...c.ui.getState().newWorkspace!.form, message: "keep me" } });
  await c.settle();
  await c.press("^s");
  await c.until(() => c.frame().includes("Start Paseo"));
  await c.press("Enter");
  await c.until(() => c.modal() === "newWorkspace");
  await c.settle();
  expect(c.frame()).toMatch(/Host +‹ local/);
  expect(c.frame()).toContain("keep me");
  expect(c.frame()).not.toContain("Set up Paseo…");
});
