import { afterEach, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { AppRoot, createAppState } from "../src/app-root";
import type { HostConfig } from "../src/config/hosts";
import { parseHostAddress } from "../src/ui/modals/HostsModals";

let done: (() => unknown) | null = null;
afterEach(async () => {
  await done?.();
  done = null;
});

/** The app with two hosts nobody answers on, and every connection it opens. */
async function setup(first: Partial<HostConfig> = {}, height = 40) {
  const hosts: HostConfig[] = [
    { id: "a", label: "devbox", url: "ws://127.0.0.1:1/ws", ...first },
    { id: "b", label: "other", url: "ws://127.0.0.1:2/ws" },
  ];
  const state = createAppState({ hostsFile: { defaultHostId: "a", hosts } });
  state.runtimes.start();
  const dialled: (string | undefined)[][] = [];
  const rt = state.runtimes.get("a")!;
  rt.reconnect = (c) => void dialled.push([c.url, c.password]);
  const t = await testRender(<AppRoot state={state} onQuit={() => {}} />, { width: 110, height });
  const settle = async () => {
    await Bun.sleep(20);
    await t.renderOnce();
  };
  const key = async (name: string, mods?: object) => {
    t.mockInput.pressKey(name, mods);
    await settle();
  };
  done = async () => {
    t.renderer.destroy();
    await state.runtimes.disposeAll();
  };
  await settle();
  return { state, t, settle, key, dialled, host: () => state.runtimes.hosts()[0]!, frame: () => t.captureCharFrame(), modal: () => state.ui.getState().modal?.kind };
}
type App = Awaited<ReturnType<typeof setup>>;

async function openEditor(x: App) {
  x.state.ui.actions.setFocus("main");
  for (const k of [" ", "h", "h"]) await x.key(k);
  expect(x.modal()).toBe("hosts");
  await x.key("e");
  expect(x.modal()).toBe("editHost");
}
const retype = async (x: App, text: string) => {
  await x.key("u", { ctrl: true });
  await x.t.mockInput.typeText(text);
  await x.settle();
};

test("Space h h, e changes a host's address, and connects to it", async () => {
  const x = await setup({ password: "s3cret" });
  x.state.store.actions.setWorkspaces("a", [{ id: "w", title: "Old daemon's" }] as never);
  await openEditor(x);
  expect(x.frame()).toContain("ws://127.0.0.1:1/ws");
  expect(x.frame()).not.toContain("s3cret");
  await retype(x, "10.0.0.7:6767");
  x.t.mockInput.pressEnter();
  await x.settle();
  expect(x.modal()).toBeUndefined();
  // The same host: its place, name and password stay.
  expect(x.host()).toEqual({ id: "a", label: "devbox", url: "ws://10.0.0.7:6767/ws", password: "s3cret" });
  expect(x.dialled).toEqual([["ws://10.0.0.7:6767/ws", "s3cret"]]);
  const host = x.state.store.getState().hosts.a!;
  expect([host.config.url, host.workspaces, host.loaded.workspaces, host.connection.status]).toEqual(["ws://10.0.0.7:6767/ws", {}, false, "connecting"]);
});

test("only a new name does not touch the connection", async () => {
  const x = await setup();
  x.state.store.actions.setWorkspaces("a", [{ id: "w", title: "Mine" }] as never);
  await openEditor(x);
  x.t.mockInput.pressTab();
  await x.settle();
  await retype(x, "workstation");
  x.t.mockInput.pressEnter();
  await x.settle();
  expect(x.host()).toEqual({ id: "a", label: "workstation", url: "ws://127.0.0.1:1/ws", password: undefined });
  expect(x.dialled).toEqual([]);
  expect(Object.keys(x.state.store.getState().hosts.a!.workspaces)).toEqual(["w"]);
});

test("the password can be replaced or forgotten, and is never shown", async () => {
  const x = await setup({ password: "old" });
  const toPassword = async () => {
    await openEditor(x);
    for (let i = 0; i < 2; i++) {
      x.t.mockInput.pressTab();
      await x.settle();
    }
  };
  await toPassword();
  await x.t.mockInput.typeText("hunter");
  await x.t.mockInput.pasteBracketedText("2\n");
  await x.settle();
  expect(x.frame()).not.toContain("hunter");
  expect(x.frame()).toContain("•••••••");
  x.t.mockInput.pressEnter();
  await x.settle();
  expect(x.host().password).toBe("hunter2");
  await toPassword();
  await x.key("u", { ctrl: true });
  expect(x.frame()).toContain("will be forgotten");
  x.t.mockInput.pressEnter();
  await x.settle();
  expect(x.host().password).toBeUndefined();
  expect(x.dialled).toEqual([["ws://127.0.0.1:1/ws", "hunter2"], ["ws://127.0.0.1:1/ws", undefined]]);
});

test("a bad address, or one that another host has, is refused in the form", async () => {
  const x = await setup();
  await openEditor(x);
  for (const [text, says] of [["nonsense", "Use host:port"], ["127.0.0.1:2", '"other" already has that address']] as const) {
    await retype(x, text);
    x.t.mockInput.pressEnter();
    await x.settle();
    expect(x.frame()).toContain(says);
    expect(x.modal()).toBe("editHost");
  }
  x.t.mockInput.pressEscape();
  await Bun.sleep(60);
  await x.settle();
  expect(x.host().url).toBe("ws://127.0.0.1:1/ws");
  expect(x.dialled).toEqual([]);
  expect(parseHostAddress("ws://two words")).toHaveProperty("error");
  expect(parseHostAddress("wss://box.x.ts.net")).toEqual({ url: "wss://box.x.ts.net/ws" });
});

test("all fields fit on a short screen", async () => {
  const x = await setup({}, 14);
  await openEditor(x);
  for (const text of ["Address", "Name", "Password", "save"]) expect(x.frame()).toContain(text);
});
