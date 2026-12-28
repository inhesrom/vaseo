/** Which thinking level a new agent starts with. */
import { isDelegatedAgent } from "@getpaseo/protocol/agent-labels";
import type { PaseoAgent } from "@getpaseo/client";
import type { ModelList } from "./simple";

export interface ThinkingLevel {
  /** Null when nothing says what the model would use; then none is sent. */
  id: string | null;
  label: string;
  /** Where it comes from, when you did not pick it. */
  note: string;
}

/**
 * The level you picked, else the one your last agent like it ran with, else the model's default.
 * It is always sent with the new agent: what a provider does without one depends on its own settings
 * on the host (pi's defaultThinkingLevel), which the daemon's catalogue does not know about.
 * Undefined when the model has no levels.
 */
export function thinkingLevel(model: ModelList[number] | undefined, provider: string, picked: string | null, agents: Record<string, PaseoAgent> | undefined, current?: string): ThinkingLevel | undefined {
  const options = model?.thinkingOptions ?? [];
  if (!model || !options.length) return undefined;
  const option = (id: string | null | undefined) => options.find((o) => o.id === id);
  const mine = option(picked);
  if (mine) return { ...mine, note: "" };
  const rank = (a: PaseoAgent) => (a.model === model.id ? 2 : 0) + (a.id === current ? 1 : 0);
  const last = Object.values(agents ?? {})
    .filter((a) => a.provider === provider && !isDelegatedAgent(a) && option(levelOf(a)))
    .sort((a, b) => rank(b) - rank(a) || b.updatedAt.localeCompare(a.updatedAt))[0];
  if (last) return { ...option(levelOf(last))!, note: "like your last agent" };
  const usual = option(model.defaultThinkingOptionId);
  return usual ? { ...usual, note: "model default" } : { id: null, label: "model default", note: "the host does not say which" };
}

const levelOf = (a: PaseoAgent) => a.effectiveThinkingOptionId ?? a.thinkingOptionId;

/** The level before or after; "model default" is only among them while the real one is unknown. */
export function stepThinking(model: ModelList[number] | undefined, now: ThinkingLevel | undefined, dir: number): string | null {
  const ids = [...(now?.id === null ? [null] : []), ...(model?.thinkingOptions ?? []).map((o) => o.id)];
  return ids[(ids.indexOf(now?.id ?? null) + dir + ids.length) % ids.length] ?? null;
}
