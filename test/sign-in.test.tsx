import { expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { AppRoot, createAppState } from "../src/app-root";

test("a host that wants a password asks for it, hidden, and passes it on once", async () => {
  const state = createAppState();
  state.store.actions.addHost({ id: "h", label: "devbox", url: "ws://x/ws" });
  const given: string[][] = [];
  state.runtimes.setPassword = async (id, password) => void given.push([id, password]);
  const t = await testRender(<AppRoot state={state} />, { width: 100, height: 24 });
  const settle = async () => {
    await Bun.sleep(20);
    await t.renderOnce();
  };
  try {
    state.store.actions.setConnection("h", { status: "disconnected", error: "Password required" });
    await settle();
    await settle();
    expect(t.captureCharFrame()).toContain("Sign in to devbox");
    await t.mockInput.typeText("hunter");
    await t.mockInput.pasteBracketedText("2 x\n");
    await settle();
    expect(t.captureCharFrame()).not.toContain("hunter");
    expect(t.captureCharFrame()).toContain("•••••••••");
    t.mockInput.pressEnter();
    await settle();
    expect(given).toEqual([["h", "hunter2 x"]]);
    state.store.actions.setConnection("h", { status: "disconnected", error: "Incorrect password" });
    await settle();
    await settle();
    expect(t.captureCharFrame()).toContain("not accepted");
  } finally {
    t.renderer.destroy();
  }
});
