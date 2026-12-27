import { expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { AppRoot, createAppState } from "../src/app-root";
import { sanitizeSettings } from "../src/config/settings";
import type { HostRuntime } from "../src/paseo/host-runtime";

const ws = (id: string, projectId: string, extra = {}) => ({ id, projectId, title: id, status: "done", workspaceDirectory: `/r/${id}`, ...extra });

async function open() {
  const state = createAppState();
  const { store, ui } = state;
  for (const [id, label] of [["mac", "Mac Mini"], ["ryzen", "mini-ryzen"], ["away", "offline-box"]] as const) store.actions.addHost({ id, label, url: `ws://${id}/ws` });
  store.actions.setProjects("mac", [{ projectId: "p", projectKey: "remote:gh/app", projectDisplayName: "app" }] as never);
  store.actions.setWorkspaces("mac", [ws("Alpha", "p", { statusEnteredAt: "2026-03-01T00:00:00Z" })] as never);
  store.actions.setProjects("ryzen", [{ projectId: "q", projectKey: "remote:gh/app", projectDisplayName: "app" }] as never);
  store.actions.setWorkspaces("ryzen", [ws("Bravo", "q", { status: "attention", statusEnteredAt: "2026-02-01T00:00:00Z" })] as never);
  ui.actions.selectWorkspace("mac", "Alpha");
  const defaults: string[] = [];
  const calls: string[] = [];
  state.runtimes.setDefaultHost = (id) => void defaults.push(id);
  state.runtimes.get = (host) => ({
    archiveWorkspace: async (id: string) => void calls.push(`archive ${host}/${id}`),
    setPinned: async (id: string) => void calls.push(`pin ${host}/${id}`),
    removeProject: async (id: string) => (calls.push(`remove ${host}/${id}`), []),
  }) as unknown as HostRuntime;
  const t = await testRender(<AppRoot state={state} />, { width: 100, height: 30 });
  const settle = async () => {
    await Bun.sleep(25);
    await t.renderOnce();
    return t.captureCharFrame();
  };
  const press = async (key: string) => {
    if (key === "enter") t.mockInput.pressEnter();
    else if (key === "esc") t.mockInput.pressEscape();
    else t.mockInput.pressKey(key);
    return settle();
  };
  await settle();
  return { state, t, settle, press, defaults, calls };
}

test("workspaces of all hosts are listed together, and opening one makes its host active", async () => {
  const { state, t, press, settle, defaults, calls } = await open();
  const { store, ui } = state;
  try {
    const frame = await settle();
    for (const text of ["Workspaces", "by project", "Alpha", "Bravo", "Mac Mini", "mini-ryzen", "offline-box"]) expect(frame).toContain(text);
    expect(frame.match(/▾ app/g)).toHaveLength(1);

    ui.actions.setCursor("ryzen:ws:Bravo");
    await press("f");
    expect(calls).toEqual(["pin ryzen/Bravo"]); // the row's host, not the active one
    expect(store.getState().activeHostId).toBe("mac");
    await press("enter");
    expect([store.getState().activeHostId, ui.getState().viewHost, ui.getState().selectedWorkspace.ryzen, ui.getState().focus]).toEqual(["ryzen", "ryzen", "Bravo", "main"]);
    expect(ui.getState().selectedWorkspace.mac).toBe("Alpha");
    expect(defaults).toEqual(["ryzen"]);

    ui.actions.setFocus("sidebar");
    ui.actions.setCursor("mac:ws:Alpha");
    await press("a");
    expect(ui.getState().modal).toMatchObject({ payload: { hostId: "mac", workspaceId: "Alpha" } });
    await press("y");
    expect(calls.at(-1)).toBe("archive mac/Alpha");
    expect(ui.getState().focus).toBe("sidebar");
  } finally {
    t.renderer.destroy();
  }
});

test("removing a project that is on two hosts asks which one", async () => {
  const { state, t, press, calls } = await open();
  try {
    state.ui.actions.setCursor("mac:p");
    const menu = await press("a");
    expect(menu).toContain("Remove from Mac Mini…");
    expect(menu).toContain("Remove from mini-ryzen…");
    expect(calls).toEqual([]);
    for (let i = 0; i < 3; i++) await press("j");
    const confirm = await press("enter");
    expect(state.ui.getState().modal).toMatchObject({ action: "project.remove", payload: { hostId: "ryzen", projectId: "q" } });
    expect(confirm).toContain("Paseo on mini-ryzen");
    await press("esc");
    await press("h"); // folds on both hosts
    expect(state.ui.getState().collapsed).toEqual({ "mac:p": true, "ryzen:q": true });
    await press("l");
    expect(state.ui.getState().collapsed).toEqual({});
  } finally {
    t.renderer.destroy();
  }
});

test("s and a click on the header choose the grouping", async () => {
  const { state, t, press, settle } = await open();
  const groupBy = () => state.settings.getState().settings.groupBy;
  try {
    expect(await press("s")).toContain("Group workspaces by");
    await press("j");
    const frame = await press("enter");
    expect(groupBy()).toBe("status");
    expect(frame.indexOf("Ready to review")).toBeGreaterThan(0);
    expect(frame.indexOf("Done")).toBeGreaterThan(frame.indexOf("Bravo"));
    expect(frame).toContain("Mac Mini · app");
    const y = frame.split("\n").findIndex((l) => l.includes("by status"));
    await t.mockMouse.click(frame.split("\n")[y]!.indexOf("by status") + 2, y);
    await settle();
    expect(state.ui.getState().modal?.kind).toBe("groupBy");
    await press("j");
    expect(await press("enter")).toContain("no groups");
    expect(groupBy()).toBe("none");
  } finally {
    t.renderer.destroy();
  }
});

test("an unknown grouping falls back to projects", () => {
  expect(sanitizeSettings({ groupBy: "status" }).groupBy).toBe("status");
  expect(sanitizeSettings({ groupBy: "moon" }).groupBy).toBe("project");
});
