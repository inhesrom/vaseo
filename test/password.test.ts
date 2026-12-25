import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("a host's password is remembered on this device only, and can be forgotten", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vaseo-pw-"));
  // Its own process: the config folder is read once, at import.
  const script = `
    import { RuntimeManager } from "./src/paseo/runtime-manager";
    import { createSessionStore } from "./src/stores/session";
    import { readFileSync } from "node:fs";
    const file = process.env.VASEO_CONFIG_DIR + "/hosts.json";
    const m = new RuntimeManager(createSessionStore(), { persist: true, hostsFile: { defaultHostId: "h", hosts: [{ id: "h", label: "h", url: "ws://127.0.0.1:9/ws" }] } });
    m.start();
    await m.setPassword("h", "s3cret");
    console.log(readFileSync(file, "utf8").includes("s3cret"), m.hosts()[0].password);
    await m.forgetPassword("h");
    console.log(readFileSync(file, "utf8").includes("s3cret"), m.hosts()[0].password);
    process.exit(0);`;
  const p = Bun.spawn([process.execPath, "-e", script], { cwd: join(import.meta.dir, ".."), env: { ...process.env, VASEO_CONFIG_DIR: dir }, stderr: "pipe" });
  expect((await new Response(p.stdout).text()).trim().split("\n")).toEqual(["true s3cret", "false undefined"]);
  expect(statSync(join(dir, "hosts.json")).mode & 0o077).toBe(0);
  expect(readFileSync(join(dir, "hosts.json"), "utf8")).toContain("127.0.0.1:9");
});
