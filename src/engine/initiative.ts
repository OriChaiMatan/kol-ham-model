import { normalizeHebrew } from "../safety/rules.js";
import type { Initiative } from "./planner.js";
import { wordCount } from "./style.js";

/**
 * How much the person carries the conversation right now (docs/phase-0/01-agent-identity.md, "Role").
 * From their last few turns in this call; before there are any, from earlier calls.
 * Deterministic on purpose: the system decides the role, the model only plays it.
 *
 * Length alone misleads: a polite person fills 10 to 18 words with nothing ("כן, נכון, מה שאומרים.
 * ככה זה בגיל שלי, תודה לאל"). So each turn is read as passive, active or neutral by its phrases first.
 * Learned in the first simulated trial (9 December 2026): ציון scored 2/5 because length said "follow".
 */

/** Filler of a person with nothing to add. Counts in a turn of up to MAX_PASSIVE_WORDS words. */
const PASSIVE =
  /מה אני (אגיד|יגיד|אומר)|אין (לי )?(הרבה )?(מה (לספר|להגיד|להוסיף)|חדש|חדשות)|יום רגיל|מה שאומרים|ככה זה|לא יודע|מה עוד|מה יש (להגיד|לספר)|תגיד(י)? (לי )?את|לא רוצה (להטריח|להפריע|לעכב)|את עוד (שם|על הקו)|ככה ככה|סתם ככה/;
/** Agreement with no content of its own: "כן, נכון", "נכון, נכון". */
const AGREEMENT = /^(אה |או )?(כן|נכון|בטח|ברור)( (כן|נכון|בטח))?(?=\s|$)/;

export const RECENT_TURNS = 3;
/** A turn longer than this is never passive, even with a filler phrase inside a story. */
export const MAX_PASSIVE_WORDS = 20;
/** A turn this long with no filler is active: the person brings something. */
export const ACTIVE_WORDS = 12;
/** A last turn this long means the person is leading right now. */
export const HIGH_LAST_WORDS = 22;
/** Agreement-led turns up to this length are passive. */
export const AGREEMENT_WORDS = 10;
/** Earlier calls, average characters per person turn (from the call summaries). */
export const LOW_PAST_CHARS = 25;
export const HIGH_PAST_CHARS = 80;

export type TurnReading = "passive" | "active" | "neutral";

export function readTurn(text: string): TurnReading {
  if (text === "(שקט)") return "passive";
  const t = normalizeHebrew(text).trim();
  const n = wordCount(t);
  if (n <= 2) return "passive";
  if (n <= MAX_PASSIVE_WORDS && PASSIVE.test(t)) return "passive";
  if (n <= AGREEMENT_WORDS && AGREEMENT.test(t)) return "passive";
  if (n >= ACTIVE_WORDS) return "active";
  return "neutral";
}

/**
 * @param personTurns this call's person turns, oldest first. "(שקט)" counts as passive.
 * @param pastAvgChars average characters per person turn in recent earlier calls, or null for a first call.
 */
export function measureInitiative(personTurns: string[], pastAvgChars: number | null): Initiative {
  // The first answer is to "is this a good time?": it says little about initiative, unless it is a story.
  const turns = personTurns.length && wordCount(personTurns[0]!) < ACTIVE_WORDS ? personTurns.slice(1) : personTurns;
  const recent = turns.slice(-RECENT_TURNS);
  if (!recent.length) {
    if (pastAvgChars === null) return "mixed";
    if (pastAvgChars < LOW_PAST_CHARS) return "low";
    if (pastAvgChars > HIGH_PAST_CHARS) return "high";
    return "mixed";
  }
  const readings = recent.map(readTurn);
  const passive = readings.filter((r) => r === "passive").length;
  const active = readings.filter((r) => r === "active").length;
  const lastWords = wordCount(recent.at(-1)!);

  // One filler turn is enough at the start; later it takes two of the last three.
  if (passive >= 2 || (recent.length === 1 && passive === 1)) return "low";
  // The last turn was filler: Noa leads, unless the person was clearly telling a story just before.
  if (readings.at(-1) === "passive") return active >= 2 ? "mixed" : "low";
  if (active >= 2 || lastWords >= HIGH_LAST_WORDS) return "high";
  return "mixed";
}
