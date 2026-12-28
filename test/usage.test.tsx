import { expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { demoState, HOST, seed, usage } from "../scripts/demo-data";
import { AppRoot } from "../src/app-root";
import { timeUntil, usageLine, usageSummary, usedPercent, usageLevel, withAccountNumbers, type UsageReport } from "../src/paseo/usage";
import { createSessionStore } from "../src/stores/session";
import { usageLines } from "../src/ui/modals/UsageModal";

const report = (windows: object[], extra: object = {}) =>
  ({ id: "x", sourceId: "x", sourceLabel: "X", account: {}, fetchedAt: "2026-01-01T00:00:00Z", report: { status: "available", windows }, ...extra }) as UsageReport;

test("the summary takes the windows the source marks, else the first two it has numbers for", () => {
  expect(usageSummary(usage()).map((p) => [p.text, p.level])).toEqual([["5h 34%", "ok"], ["wk 78%", "warning"]]);
  const plain = report([{ id: "a", label: "Daily", usedPct: null }, { id: "b", label: "Weekly", remainingPct: 5 }, { id: "c", label: "", shortLabel: "", usedPct: 12.4 }, { id: "d", label: "Monthly", usedPct: 1 }]);
  expect(usageSummary([plain])).toEqual([{ text: "Weekly 95%", level: "danger" }, { text: "12%", level: "ok" }]);
  expect(usageSummary([])).toEqual([]);
  expect(usageSummary(undefined)).toEqual([]);
});

test("a failed read keeps the last numbers", () => {
  const last = { fetchedAt: "2026-01-01T00:00:00Z", report: { status: "available", windows: [{ id: "a", label: "Session", shortLabel: "5h", usedPct: 40 }] } };
  const failed = report([], { report: { status: "error", error: "rate limited" }, lastSuccessful: last });
  expect(usageSummary([failed]).map((p) => p.text)).toEqual(["5h 40%"]);
  const lines = usageLines([failed], new Set(["x"]));
  expect(lines.map((l) => l.kind)).toEqual(["head", "limit", "note"]);
  expect(lines[2]).toMatchObject({ text: "rate limited", problem: true });
});

const failed = (error: string, extra: object = {}) => report([], { report: { status: "error", error }, ...extra });

test("an agent whose own sign-in cannot be read shows the same account's numbers, never another's", async () => {
  const good = report([{ id: "five_hour", label: "Session", shortLabel: "5h", usedPct: 11 }]);
  const other = report([{ id: "five_hour", label: "Session", shortLabel: "5h", usedPct: 99 }], { id: "y" });
  let asked = 0;
  const all = (list: UsageReport[]) => async () => (asked++, list);
  expect(await withAccountNumbers([failed("Rate limited by Claude.")], all([other, good]))).toEqual([good]);
  expect(await withAccountNumbers([failed("Rate limited by Claude.")], all([other]))).toEqual([failed("Rate limited by Claude.")]);
  const stale = failed("x", { lastSuccessful: { fetchedAt: "2026-01-01T00:00:00Z", report: good.report } });
  expect(await withAccountNumbers([failed("x")], all([stale]))).toEqual([stale]); // old numbers beat none
  expect(await withAccountNumbers([failed("x")], async () => { throw new Error("offline"); })).toEqual([failed("x")]);
  asked = 0;
  expect(await withAccountNumbers([good], all([other]))).toEqual([good]);
  expect(await withAccountNumbers([], all([other]))).toEqual([]);
  expect(asked).toBe(0); // nothing more to ask for
});

test("without numbers the line says why, unless there is no limit to show", () => {
  const line = (r: UsageReport) => usageLine([r]).map((p) => p.text);
  const unavailable = (problem: object) => report([], { report: { status: "unavailable", problem } });
  expect(line(failed("Rate limited by Claude."))).toEqual(["usage: rate limited"]);
  expect(line(failed("Claude usage API returned 500"))).toEqual(["usage: could not be read"]);
  expect(line(unavailable({ kind: "expired", expiresAt: "2026-01-01T00:00:00Z" }))).toEqual(["usage: sign-in expired"]);
  expect(line(unavailable({ kind: "rejected", status: 401 }))).toEqual(["usage: sign-in refused"]);
  expect(line(unavailable({ kind: "no_quota", detail: "API key" }))).toEqual([]);
  expect(usageLine(usage()).map((p) => p.text)).toEqual(["5h 34%", "wk 78%"]);
  expect(usageLine(undefined)).toEqual([]);
});

test("shares are clamped, and times read like a clock", () => {
  expect(usedPercent({ id: "a", label: "a", usedPct: 130 })).toBe(100);
  expect(usageLevel({ id: "a", label: "a", usedPct: 95, tone: "ok" })).toBe("ok");
  const now = Date.parse("2026-01-01T00:00:00Z");
  const at = (minutes: number) => timeUntil(new Date(now + minutes * 60_000).toISOString(), now);
  expect([at(5), at(60), at(134), at(1440), at(3300), at(-5), timeUntil(null)]).toEqual(["5m", "1h", "2h 14m", "1d", "2d 7h", "", ""]);
});

test("a pushed report updates every agent on that account and no other", () => {
  const store = createSessionStore();
  const [claude, codex] = usage() as [UsageReport, UsageReport];
  store.actions.setUsage("h:a", [claude]);
  store.actions.setUsage("h:b", [claude]);
  store.actions.setUsage("h:c", [codex]);
  store.actions.setUsage("other:a", [claude]);
  const next = report([{ id: "five_hour", label: "Session", shortLabel: "5h", usedPct: 99 }], { id: "claude" });
  store.actions.updateUsageReport("h", next);
  const s = store.getState().usage;
  expect([s["h:a"], s["h:b"]]).toEqual([[next], [next]]);
  expect(s["h:c"]).toEqual([codex]);
  expect(s["other:a"]).toEqual([claude]);
});

test("Space u lists every subscription, this agent's first; r asks the vendors again", async () => {
  const state = demoState({ theme: "catppuccin-mocha" });
  seed(state, { workspace: "w-checkout", agent: "a-checkout" });
  const asked: boolean[] = [];
  const base = (state.runtimes as unknown as { get: () => object }).get();
  Object.assign(state.runtimes, { get: () => ({ ...base, usageReports: async (fresh: boolean) => { asked.push(fresh); return [...usage()].reverse(); } }) });
  state.ui.actions.setFocus("main");
  const t = await testRender(<AppRoot state={state} />, { width: 130, height: 36 });
  const settle = async () => {
    await Bun.sleep(25);
    await t.renderOnce();
  };
  try {
    await settle();
    expect(t.captureCharFrame()).toContain("5h 34%  wk 78%");
    t.mockInput.pressKey(" ");
    t.mockInput.pressKey("u");
    await settle();
    await settle();
    const frame = t.captureCharFrame();
    if (process.env.SHOW) console.log(frame);
    expect(frame).toContain("Usage · workstation");
    expect(frame).toMatch(/Claude {2}this agent {2}Max 20x · you@acme\.dev/);
    expect(frame).toMatch(/Session +▰+▱+ +34% +resets in 2h 14m/);
    expect(frame).toContain("The sign-in has expired; Cursor renews it");
    expect(frame.indexOf("Claude  this agent")).toBeLessThan(frame.indexOf("Codex"));
    expect(asked).toEqual([false]);
    t.mockInput.pressKey("r");
    await settle();
    expect(asked).toEqual([false, true]);
    t.mockInput.pressKey("q");
    await settle();
    expect(state.ui.getState().modal).toBeNull();
  } finally {
    t.renderer.destroy();
  }
});
