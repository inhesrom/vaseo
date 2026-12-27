/**
 * How much of a subscription is used up, as the daemon's usage sources report it: Claude's five-hour
 * and weekly limits, Codex's, and so on. Pure rules; HostRuntime does the asking.
 */
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";

export type UsageReport = Awaited<ReturnType<DaemonClient["listUsageReports"]>>["reports"][number];
type Available = Extract<UsageReport["report"], { status: "available" }>;
export type UsageWindow = Available["windows"][number];
type Balance = NonNullable<Available["balances"]>[number];

export type UsageLevel = "ok" | "warning" | "danger";

/** The numbers to show: the latest ones, or the last that could be read. */
export const usageNumbers = (r: UsageReport): Available | undefined => (r.report.status === "available" ? r.report : r.lastSuccessful?.report);

export function usedPercent(w: UsageWindow): number | null {
  const used = w.usedPct ?? (w.remainingPct == null ? null : 100 - w.remainingPct);
  return used === null ? null : Math.max(0, Math.min(100, Math.round(used)));
}

/** The source's own judgement first: it knows the pace, not only the share. */
export function usageLevel(w: UsageWindow): UsageLevel {
  if (w.tone === "danger" || w.tone === "warning" || w.tone === "ok") return w.tone;
  const used = usedPercent(w) ?? 0;
  return used >= 90 ? "danger" : used >= 75 ? "warning" : "ok";
}

export interface UsagePart {
  text: string;
  level: UsageLevel;
}

/** One line for an agent: "5h 23%", "wk 41%". The source marks the windows that matter most. */
export function usageSummary(reports: UsageReport[] | undefined): UsagePart[] {
  const windows = reports?.map((r) => usageNumbers(r)?.windows ?? []).find((list) => list.some((w) => usedPercent(w) !== null)) ?? [];
  const known = windows.filter((w) => usedPercent(w) !== null);
  const marked = known.filter((w) => w.summary);
  return (marked.length ? marked : known.slice(0, 2)).map((w) => ({
    text: [w.shortLabel ?? w.label, `${usedPercent(w)}%`].filter(Boolean).join(" "),
    level: usageLevel(w),
  }));
}

/** "2h 14m" until a time; "" when it is unknown or past. */
export function timeUntil(iso: string | null | undefined, now = Date.now()): string {
  const minutes = Math.ceil((Date.parse(iso ?? "") - now) / 60_000);
  if (!(minutes > 0)) return "";
  const [d, h, m] = [Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24, minutes % 60];
  return d ? `${d}d${h ? ` ${h}h` : ""}` : h ? `${h}h${m ? ` ${m}m` : ""}` : `${m}m`;
}

const amount = (n: number, unit: Balance["unit"]) => (unit === "usd" ? `$${n.toFixed(2)}` : `${n.toLocaleString("en-US")} ${unit}`);
export function balanceText(b: Balance): string {
  if (b.used != null && b.limit != null) return `${amount(b.used, b.unit)} of ${amount(b.limit, b.unit)}`;
  if (b.remaining != null) return `${amount(b.remaining, b.unit)} left`;
  return b.used != null ? `${amount(b.used, b.unit)} used` : "";
}

/** Why there are no fresh numbers, or "" when there are. */
export function usageProblem({ report }: UsageReport): string {
  if (report.status === "available") return "";
  if (report.status === "not_fetched") return "Only read when you ask: press r";
  if (report.status === "error") return report.error || "Could not be read";
  const p = report.problem;
  if (p.kind === "no_quota") return p.detail || "No limits to show";
  return `${p.kind === "expired" ? "The sign-in has expired" : `The sign-in was refused (${p.status})`}${p.refreshedBy ? `; ${p.refreshedBy} renews it` : ""}`;
}
