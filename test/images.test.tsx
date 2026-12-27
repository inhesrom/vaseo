import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { NativeImage } from "@opentui/core";
import { testRender } from "@opentui/react/test-utils";
import { AppRoot, createAppState } from "../src/app-root";
import { HostRuntime } from "../src/paseo/host-runtime";
import { emptyTimeline, hydrateTimeline } from "../src/paseo/timeline";
import { timelineKey } from "../src/stores/session";
import { localImages, shownPictures } from "../src/ui/images";
import { visibleRows } from "../src/web/image-layer";

/** A bitmap no viewer would call blank: left half red, right half blue. */
const PNG = (() => {
  const zlib = require("node:zlib") as typeof import("node:zlib");
  const [w, h] = [320, 160];
  const rows = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rows[y * (w * 3 + 1) + 1 + x * 3 + (x < w / 2 ? 0 : 2)] = 255;
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return new Uint8Array(Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]));
})();

let opened: string[] = [];
let spawn: ReturnType<typeof spyOn>;
beforeEach(() => {
  opened = [];
  spawn = spyOn(Bun, "spawn").mockImplementation(((cmd: string[]) => void opened.push(cmd.at(-1)!)) as never);
});
afterEach(() => spawn.mockRestore());

async function mount(items: object[], load: (source: string) => Promise<Uint8Array> = async () => PNG) {
  const state = createAppState();
  const { store, ui } = state;
  const at = new Date().toISOString();
  store.actions.addHost({ id: "h", label: "Host", url: "ws://localhost/ws" });
  store.actions.setWorkspaces("h", [{ id: "w", title: "Workspace" }] as never);
  store.actions.setAgents("h", [{ id: "a", workspaceId: "w", title: "Agent a", status: "idle", provider: "claude", cwd: "/repo", createdAt: at, updatedAt: at }] as never);
  store.actions.updateTimeline(timelineKey("h", "a"), () => hydrateTimeline(emptyTimeline(), { epoch: "E", endCursor: { epoch: "E", seq: 9 }, entries: items.map((item) => ({ item })) } as never));
  ui.actions.selectWorkspace("h", "w");
  ui.actions.setFocus("main");
  const asked: [string, string | undefined][] = [];
  state.runtimes.get = () =>
    ({
      openTimeline: () => () => {}, loadChanges: async () => {},
      imageBytes: (source: string, cwd?: string) => (asked.push([source, cwd]), load(source)),
      workspaceImage: (_w: string, source: string) => (asked.push([source, undefined]), load(source)),
      readFile: async () => { throw new Error("images are not read as text"); },
    }) as unknown as HostRuntime;
  const t = await testRender(<AppRoot state={state} />, { width: 120, height: 44 });
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await Bun.sleep(25);
      await t.renderOnce();
    }
  };
  await settle();
  return { ui, store, t, settle, asked, frame: () => t.captureCharFrame() };
}
/** Colours of the cells in the middle of each half of the only picture. */
const halves = (t: Awaited<ReturnType<typeof mount>>["t"]) => {
  const { image } = [...shownPictures][0]!;
  const line = t.captureSpans().lines[image.y + 2]!;
  const at = (x: number) => {
    let from = 0;
    const span = line.spans.find((s) => (from += s.width) > x)!;
    return span.bg.toInts().slice(0, 3).map((v, i) => Math.max(v, span.text.trim() ? span.fg.toInts()[i]! : 0));
  };
  return [at(image.x + 3), at(image.x + image.width - 3)];
};

test("an image in an answer and one you attached are drawn, and a click opens them", async () => {
  for (const [item, source] of [
    [{ type: "assistant_message", text: "Here:\n\n![A chart](file:///tmp/a%20b/chart.png)\n\nDone." }, "file:///tmp/a%20b/chart.png"],
    [{ type: "user_message", text: "", images: [{ id: "u", fileName: "image.png", mimeType: "image/png", size: 1, path: "/home/uploads/u/image.png" }] }, "/home/uploads/u/image.png"],
  ] as const) {
    const c = await mount([item]);
    try {
      expect(c.asked).toEqual([[source, "/repo"]]);
      const { image } = [...shownPictures][0]!;
      expect(image.width / image.height).toBeCloseTo(4, 0); // twice as wide as high, in cells half as wide
      const [left, right] = halves(c.t);
      expect(left![0]).toBeGreaterThan(200);
      expect(right![2]).toBeGreaterThan(200);
      expect(c.frame()).not.toContain("chart.png");
      await c.t.mockMouse.drag(1, 30, image.x + 2, image.y + 2);
      expect(opened.filter((x) => x.endsWith("image.png"))).toEqual([]);
      opened = [];
      await c.t.mockMouse.click(image.x + 2, image.y + 2);
      expect(opened).toHaveLength(1);
      expect(opened[0]).toEndWith("image.png");
      expect(new Uint8Array(await Bun.file(opened[0]!).arrayBuffer())).toEqual(PNG);
    } finally {
      c.t.renderer.destroy();
    }
    expect(shownPictures.size).toBe(0);
    opened = [];
  }
});

test("a picture stays put while the conversation around it changes", async () => {
  const c = await mount([{ type: "assistant_message", text: "Look:\n\n![A chart](/tmp/chart.png)" }]);
  try {
    const before = [...shownPictures][0];
    expect(before).toBeDefined();
    c.ui.actions.setFocus("sidebar");
    await c.settle();
    c.store.actions.upsertAgent("h", { ...c.store.getState().hosts.h!.agents.a!, title: "Renamed", status: "running" } as never);
    c.store.actions.updateTimeline(timelineKey("h", "a"), (s) => ({ ...s, entries: [...s.entries, { ...s.entries.at(-1)!, key: "next", item: { type: "assistant_message", text: "More" } }] }));
    await c.settle();
    expect([...shownPictures]).toEqual([before!]);
    expect(c.asked).toHaveLength(1);
  } finally {
    c.t.renderer.destroy();
  }
});

test("an image file opens as a picture", async () => {
  const c = await mount([]);
  try {
    c.ui.actions.setFilePath("docs/logo.png");
    await c.settle();
    expect(c.asked).toEqual([["docs/logo.png", undefined]]);
    expect(shownPictures.size).toBe(1);
  } finally {
    c.t.renderer.destroy();
  }
});

test("an image that cannot be read or drawn says why", async () => {
  const item = { type: "assistant_message", text: "![A chart](missing.png)" };
  for (const [load, says] of [
    [async () => { throw new Error("File not found"); }, "A chart · File not found"],
    [async () => new TextEncoder().encode("<svg/>"), "A chart · this kind of image cannot be shown here"],
  ] as const) {
    const c = await mount([item], load);
    try {
      expect(c.frame()).toContain(says);
    } finally {
      c.t.renderer.destroy();
    }
  }
});

test("a remote image is never fetched: it stays a link", async () => {
  const fetched = spyOn(globalThis, "fetch");
  const c = await mount([{ type: "assistant_message", text: "![Pixel](https://evil.example/p.png?secret=1)" }]);
  try {
    expect(c.asked).toEqual([]);
    expect(fetched).not.toHaveBeenCalled();
    const lines = c.frame().split("\n");
    const y = lines.findIndex((l) => l.includes("Pixel"));
    await c.t.mockMouse.click(lines[y]!.indexOf("Pixel") + 1, y);
    expect(opened).toEqual(["https://evil.example/p.png?secret=1"]);
  } finally {
    fetched.mockRestore();
    c.t.renderer.destroy();
  }
});

test("which images markdown shows", () => {
  const sources = (md: string) => localImages(md).images.map((i) => i.source);
  expect(localImages("\n\n![Image](file:///a/b.png)\n\n")).toEqual({ images: [{ label: "Image", source: "file:///a/b.png" }], only: true });
  expect(localImages("See ![](shots/one.png) and ![two](<my shots/two.png>)")).toEqual({ images: [{ label: "Image", source: "shots/one.png" }, { label: "two", source: "my shots/two.png" }], only: false });
  expect(sources("![x](/tmp/a_\\(1\\).png) ![y](C:/shots/y.png)")).toEqual(["/tmp/a_(1).png", "C:/shots/y.png"]);
  expect(sources("`![x](a.png)`\n```md\n![y](b.png)\n```\n![z](//evil.example/z.png) ![w](HTTPS://evil.example/w.png) [link](c.png)")).toEqual([]);
});

test("images are read on the host, each in its own folder, and kept", async () => {
  const read: [string, string][] = [];
  const runtime = Object.create(HostRuntime.prototype) as HostRuntime;
  const daemon = { readFile: async (cwd: string, path: string) => (read.push([cwd, path]), { bytes: PNG }) };
  Object.defineProperties(runtime, { imageCache: { value: new Map() }, api: { value: { daemon } } });
  await runtime.imageBytes("file:///home/me/.paseo/paseo-attachments/a%20b.png", "/repo");
  await runtime.imageBytes("shots/x.png", "/repo");
  await runtime.imageBytes("shots/x.png", "/repo");
  await runtime.imageBytes("shots/x.png", "/other");
  expect(read).toEqual([["/home/me/.paseo/paseo-attachments/", "a b.png"], ["/repo", "shots/x.png"], ["/other", "shots/x.png"]]);
  expect(await runtime.imageBytes(`data:image/png;base64,${Buffer.from(PNG).toString("base64")}`, null)).toEqual(PNG);
  await expect(runtime.imageBytes("shots/x.png", null)).rejects.toThrow("no folder");
  expect(NativeImage.decode(PNG).width).toBe(320);
});

test("in the browser, only the uncovered rows of a picture are laid over the terminal", () => {
  const image = { num: 7, x: 10, y: 5, width: 20, height: 6 };
  const over = (free: (x: number, y: number) => boolean) => visibleRows({ hitTest: (x: number, y: number) => (free(x, y) ? 7 : 1) }, image);
  expect(over(() => true)).toEqual({ from: 0, to: 6 });
  expect(over((_x, y) => y >= 7)).toEqual({ from: 2, to: 6 });
  expect(over((x, y) => y < 8 || x < 25)).toEqual({ from: 0, to: 3 });
  expect(over(() => false)).toBeNull();
});
