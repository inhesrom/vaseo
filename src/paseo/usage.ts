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

/** Why an agent has no numbers, short enough for its status line. Accounts without limits need no reason. */
function usageNote(reports: UsageReport[] | undefined): UsagePart[] {
  for (const { report } of reports ?? []) {
    const why =
      report.status === "error" ? (/rate.?limit/i.test(report.error) ? "rate limited" : "could not be read")
      : report.status === "unavailable" && report.problem.kind === "expired" ? "sign-in expired"
      : report.status === "unavailable" && report.problem.kind === "rejected" ? "sign-in refused"
      : "";
    if (why) return [{ text: `usage: ${why}`, level: "ok" }];
  }
  return [];
}

/** What an agent's status line says: its limits, or why they are missing. */
export function usageLine(reports: UsageReport[] | undefined): UsagePart[] {
  const summary = usageSummary(reports);
  return summary.length ? summary : usageNote(reports);
}

/**
 * An agent's own sign-in can fail to be read, for example when the vendor limits how often it may ask,
 * while another tool is signed in to the same account and can. Reports with one id are one account, so
 * its numbers are right for the agent too.
 */
export async function withAccountNumbers(own: UsageReport[], everything: () => Promise<UsageReport[]>): Promise<UsageReport[]> {
  if (own.every((r) => r.report.status === "available")) return own;
  const all = await everything().catch(() => []);
  return own.map((r) => {
    if (r.report.status === "available") return r;
    const same = all.find((x) => x.id === r.id);
    return same && (same.report.status === "available" || (usageNumbers(same) && !usageNumbers(r))) ? same : r;
  });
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
