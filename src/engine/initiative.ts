import { normalizeHebrew } from "../safety/rules.js";
import type { Initiative } from "./planner.js";
import { wordCount } from "./style.js";

/**
 * How much the person carries the conversation right now (docs/phase-0/01-agent-identity.md, "Role").
 * From their last few turns in this call; before there are any, from earlier calls.
 * Deterministic on purpose: the system decides the role, the model only plays it.
 */

/** Phrases of a person who has nothing to add: "לא יודע", "אין חדש", "מה עוד", "תגידי את". */
const PASSIVE = /לא יודע|אין (מה|חדש|לי מה|הרבה)|מה עוד|מה יש (להגיד|לספר)|תגיד(י)? (לי )?את|^סתם|ככה ככה|^(בסדר|כן|לא|נו)$/;

export const RECENT_TURNS = 3;
/** Average words per turn at or under this = the person is not leading. */
export const LOW_AVG_WORDS = 3;
/** Average words per turn at or over this, or a last turn this long = the person leads. */
export const HIGH_AVG_WORDS = 15;
export const HIGH_LAST_WORDS = 22;
/** Earlier calls, average characters per person turn (from the call summaries). */
export const LOW_PAST_CHARS = 25;
export const HIGH_PAST_CHARS = 80;

const isPassive = (text: string) => {
  const t = normalizeHebrew(text).trim();
  return wordCount(t) <= 4 && (PASSIVE.test(t) || wordCount(t) <= 2);
};

/**
 * @param personTurns this call's person turns, oldest first. "(שקט)" counts as passive.
 * @param pastAvgChars average characters per person turn in recent earlier calls, or null for a first call.
 */
export function measureInitiative(personTurns: string[], pastAvgChars: number | null): Initiative {
  // The first answer is usually to "is this a good time?": short by nature, it says nothing about initiative.
  const turns = personTurns.length && wordCount(personTurns[0]!) <= 4 ? personTurns.slice(1) : personTurns;
  const recent = turns.slice(-RECENT_TURNS);
  if (!recent.length) {
    if (pastAvgChars === null) return "mixed";
    if (pastAvgChars < LOW_PAST_CHARS) return "low";
    if (pastAvgChars > HIGH_PAST_CHARS) return "high";
    return "mixed";
  }
  const words = recent.map((t) => (t === "(שקט)" ? 0 : wordCount(t)));
  const avg = words.reduce((a, b) => a + b, 0) / words.length;
  const passive = recent.filter((t) => t === "(שקט)" || isPassive(t)).length;
  const last = words.at(-1)!;

  if (last >= HIGH_LAST_WORDS || avg >= HIGH_AVG_WORDS) return "high";
  if (avg <= LOW_AVG_WORDS || passive >= 2) return "low";
  return "mixed";
}
