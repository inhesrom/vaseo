import { TextAttributes } from "@opentui/core";
import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import { useEffect, useRef, useState } from "react";
import { selection } from "../../keyboard/commands";
import { balanceText, timeUntil, usageLevel, usageNumbers, usageProblem, usedPercent, type UsageLevel, type UsageReport } from "../../paseo/usage";
import { useApp } from "../../stores/context";
import { timelineKey } from "../../stores/session";
import { useTheme, type Theme } from "../../theme/theme";
import { padEnd, truncate } from "../text";
import { relativeTime } from "../time";
import { Overlay, overlayInner } from "./Overlay";

export const usageColor = (level: UsageLevel, t: Theme) => (level === "danger" ? t.error : level === "warning" ? t.warning : t.accent);

type Line =
  | { kind: "head"; name: string; detail: string; mine: boolean }
  | { kind: "limit"; label: string; used: number; level: UsageLevel; resets: string }
  | { kind: "note"; label: string; text: string; problem?: boolean }
  | { kind: "gap" };

/** Accounts as lines: the open agent's first, then those with numbers, then the ones with a problem. */
export function usageLines(reports: UsageReport[], mine: ReadonlySet<string>, now = Date.now()): Line[] {
  const rank = (r: UsageReport) => (mine.has(r.id) ? 0 : usageNumbers(r) ? 1 : 2);
  const shown = reports.filter((r) => r.defaultEnabled !== false || mine.has(r.id)).sort((a, b) => rank(a) - rank(b) || a.sourceLabel.localeCompare(b.sourceLabel));
  return shown.flatMap((r, i): Line[] => {
    const numbers = usageNumbers(r);
    const problem = usageProblem(r);
    const read = relativeTime(r.report.status === "available" ? r.fetchedAt : r.lastSuccessful?.fetchedAt, now);
    return [
      ...(i ? [{ kind: "gap" as const }] : []),
      { kind: "head", name: r.sourceLabel, detail: [numbers?.planLabel, r.account.label, numbers && read].filter(Boolean).join(" · "), mine: mine.has(r.id) },
      ...(numbers?.windows ?? []).map((w): Line => {
        const used = usedPercent(w);
        if (used === null) return { kind: "note", label: w.label, text: "not reported" };
        const [out, resets] = [timeUntil(w.runsOutAt, now), timeUntil(w.resetsAt, now)];
        return { kind: "limit", label: w.label, used, level: usageLevel(w), resets: [out && `runs out in ${out}`, resets && `resets in ${resets}`].filter(Boolean).join(" · ") };
      }),
      ...(numbers?.balances ?? []).map((b): Line => ({ kind: "note", label: b.label, text: balanceText(b) })),
      ...(numbers?.details ?? []).map((d): Line => ({ kind: "note", label: d.label, text: d.value })),
      ...(problem ? [{ kind: "note" as const, label: "", text: problem, problem: true }] : []),
    ];
  });
}

const WIDTH = 78;
const LABEL = 20;

/** Every subscription on the host: how much of each limit is used, and when it starts over. */
export function UsageModal() {
  const t = useTheme();
  const { ui, store, runtimes } = useApp();
  const dims = useTerminalDimensions();
  const [{ hostId, agentId, host }] = useState(() => selection({ ui, store }));
  const [reports, setReports] = useState<UsageReport[] | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [scroll, setScroll] = useState(0);
  const open = useRef(true);
  const busy = useRef(false);

  const load = async (fresh: boolean) => {
    const runtime = hostId ? runtimes.get(hostId) : undefined;
    if (!runtime || busy.current) return;
    busy.current = true;
    setLoading(true);
    try {
      const next = await runtime.usageReports(fresh);
      if (!open.current) return;
      setReports(next);
      setError("");
    } catch (err) {
      if (open.current) setError(err instanceof Error ? err.message : String(err));
    } finally {
      busy.current = false;
      if (open.current) setLoading(false);
    }
  };
  useEffect(() => {
    open.current = true;
    void load(false);
    return () => {
      open.current = false;
    };
  }, []);

  const own = hostId && agentId ? store.getState().usage[timelineKey(hostId, agentId)] ?? [] : [];
  const lines = reports ? usageLines(reports, new Set(own.map((r) => r.id))) : [];
  const height = Math.max(8, Math.min(dims.height - 4, 26, lines.length + 3));
  const view = height - 3;
  const max = useRef(0);
  max.current = Math.max(0, lines.length - view);
  const move = (d: number) => setScroll((s) => Math.max(0, Math.min(max.current, s + d)));
  useKeyboard((k) => {
    if (k.name === "escape" || k.name === "q") return ui.actions.closeModal();
    if (k.name === "r" && !k.ctrl && !k.meta) return void load(true);
    if (k.name === "down" || k.name === "j") return move(1);
    if (k.name === "up" || k.name === "k") return move(-1);
  });

  const inner = overlayInner(WIDTH, dims.width);
  const label = Math.min(LABEL, Math.floor(inner / 3));
  const bar = inner >= 60 ? 16 : 8;
  return (
    <Overlay title={`Usage · ${host?.config.label ?? "no host"}`} width={WIDTH} height={height} footer={`r refresh · ${lines.length > view ? "j/k scroll · " : ""}esc close`}>
      <box flexDirection="column" flexGrow={1} onMouseScroll={(e) => move(e.scroll?.direction === "up" ? -1 : 1)}>
        {lines.slice(Math.min(scroll, max.current), Math.min(scroll, max.current) + view).map((l, i) =>
          l.kind === "gap" ? <box key={i} height={1} flexShrink={0} />
          : l.kind === "head" ? (
            <text key={i} wrapMode="none">
              <span fg={t.text} attributes={TextAttributes.BOLD}>{l.name}</span>
              {l.mine ? <span fg={t.accent}>{"  this agent"}</span> : null}
              <span fg={t.subtle}>{`  ${truncate(l.detail, Math.max(0, inner - l.name.length - (l.mine ? 14 : 2)))}`}</span>
            </text>
          ) : l.kind === "limit" ? (
            <text key={i} wrapMode="none">
              <span fg={t.muted}>{` ${padEnd(truncate(l.label, label - 1), label)}`}</span>
              <span fg={usageColor(l.level, t)}>{"▰".repeat(Math.round((l.used / 100) * bar))}</span>
              <span fg={t.subtle}>{"▱".repeat(bar - Math.round((l.used / 100) * bar))}</span>
              <span fg={t.text}>{`${`${l.used}%`.padStart(5)}  `}</span>
              <span fg={t.subtle}>{truncate(l.resets, Math.max(0, inner - label - bar - 8))}</span>
            </text>
          ) : (
            <text key={i} wrapMode="none">
              <span fg={t.muted}>{l.label ? ` ${padEnd(truncate(l.label, label - 1), label)}` : " "}</span>
              <span fg={l.problem ? t.warning : t.subtle}>{truncate(l.text, inner - (l.label ? label + 1 : 1))}</span>
            </text>
          ),
        )}
        {reports && !lines.length ? <text fg={t.subtle}>{"No subscriptions found on this host."}</text> : null}
      </box>
      <text wrapMode="none" fg={error ? t.error : t.subtle}>{truncate(error || (loading ? (reports ? "Refreshing…" : "Reading usage…") : ""), inner)}</text>
    </Overlay>
  );
}
