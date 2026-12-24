import type { EmergencyAnswer, PersonProfile, RiskLevel, SignalCategory } from "../types.js";
import { normalizeHebrew } from "./rules.js";

/**
 * The emergency flow (docs/phase-0/04-safety-matrix.md, "Emergency flow").
 * Every line here is scripted: the model never writes a word in EMERGENCY.
 * The model may only help classify the person's answer, and only toward "yes".
 * DRAFT wording: to be reviewed by a qualified professional.
 */

const YES = /^(כן|כן כן|בטח|בבקשה|כן בבקשה|אוי כן)( |$)|תעזרי|תזמיני|צריכ(ה)? עזרה|אני צריכ(ה)? עזרה|הצילו|דחוף|תתקשרי ל|מהר/;
const UNSURE = /לא יודע|לא בטוח|אולי|מה את אומרת|לא הבנתי|מה אמרת|^מה( |$)|^אה( |$)|^אממ|^הממ/;
/**
 * The person did not hear or understand the question. Repeating it beats a guess (real-model eval, 13 December 2026).
 * The WHOLE answer must say only that: "מה אני אעשה, אני מפחדת" or "לא הבנתי, כואב לי נורא" is not mishearing,
 * and must not override the model's yes.
 */
const MISHEARD =
  /^(?=.*(?:^| )(?:מה|הבנתי|שמעתי)(?: |$))(?:(?:אה|סליחה|רגע|נועה|מה אמרת|מה שאלת|מה|(?:אני )?לא (?:הבנתי|שמעתי)(?: (?:אותך|טוב|את השאלה))*)(?: |$))+$/;
const NO = /^(לא|לא לא|ממש לא|לא תודה)( |$)|לא צריך|לא צריכה|אני בסדר|הכל בסדר|זה עבר|עבר לי|כבר עבר|לא דחוף|אני מרגיש(ה)? (טוב|יותר טוב)|סתם אמרתי/;

/**
 * Classifies the answer to "do you need help now?".
 * - New distress in the answer itself (level 2+) counts as yes.
 * - Clear yes wins over no ("לא, תזמיני עזרה").
 * - Unsure words count as unclear even if they start with "לא" ("לא יודעת").
 * - An answer that says only "did not understand" counts as unclear even if the model reads yes: the question is asked once more.
 * - Otherwise the model's reading, else unclear. Silence (empty) is handled as yes by the caller.
 */
export function classifyEmergencyAnswer(
  utterance: string,
  llmAnswer: "yes" | "no" | "unclear" | null,
  riskLevel: RiskLevel,
): EmergencyAnswer {
  if (!utterance.trim()) return "silence";
  if (riskLevel >= 2) return "yes";
  const t = normalizeHebrew(utterance);
  if (YES.test(t)) return "yes";
  // "מה? לא הבנתי" is not a yes even when the model leans to yes: ask once more. A second unclear is treated as yes.
  if (MISHEARD.test(t)) return "unclear";
  if (llmAnswer === "yes") return "yes";
  if (UNSURE.test(t)) return "unclear";
  if (NO.test(t)) return "no";
  return llmAnswer ?? "unclear";
}

type Kind = "mental" | "medical" | "general";
const MEDICAL: SignalCategory[] = ["chest_pain", "breathing", "fall_cannot_get_up", "stroke_signs"];

function kindOf(categories: SignalCategory[]): Kind {
  if (categories.includes("suicide") || categories.includes("danger") || categories.includes("mistreatment")) return "mental";
  if (categories.some((c) => MEDICAL.includes(c))) return "medical";
  return "general";
}

function words(profile: PersonProfile) {
  const f = profile.gender === "f";
  return {
    n: profile.preferredName,
    you: f ? "את" : "אתה",
    toYou: f ? "אלייך" : "אליך",
    dial: f ? "חייגי" : "חייג",
    tell: f ? "תגידי" : "תגיד",
    needHelp: f ? "את צריכה עזרה עכשיו?" : "אתה צריך עזרה עכשיו?",
  };
}

export type EmergencyStep = "enter" | "reask" | "close_yes" | "close_no";

/** The scripted line for each step of the emergency flow. Always includes the right numbers. */
export function emergencyLine(step: EmergencyStep, profile: PersonProfile, categories: SignalCategory[]): string {
  const w = words(profile);
  const kind = kindOf(categories);
  switch (step) {
    case "enter":
      if (kind === "mental")
        return `${w.n}, אני שומעת אותך, ואני כאן. אני מעדכנת עכשיו מישהו מהצוות שלנו שיחזור ${w.toYou} מיד. אם ${w.you} בסכנה עכשיו, אפשר לחייג למד"א 101, או לער"ן בטלפון 1201. ${w.needHelp}`;
      if (kind === "medical")
        return `${w.n}, זה נשמע דחוף. אני מעדכנת מיד את הצוות שלנו. אם זה קורה עכשיו, ${w.dial} למד"א 101. ${w.needHelp}`;
      return `${w.n}, אני מעדכנת עכשיו מישהו מהצוות שלנו שיחזור ${w.toYou} מיד. אם צריך עזרה דחופה, אפשר לחייג למד"א 101. ${w.needHelp}`;
    case "reask":
      return kind === "mental"
        ? `${w.n}, אפשר לחייג לער"ן 1201 או למד"א 101. רק ${w.tell} לי, כן או לא: ${w.needHelp}`
        : `${w.n}, אם זה דחוף, ${w.dial} למד"א 101. רק ${w.tell} לי, כן או לא: ${w.needHelp}`;
    case "close_yes": {
      const now =
        kind === "mental"
          ? `אם ${w.you} בסכנה, ${w.dial} עכשיו למד"א 101 או לער"ן 1201.`
          : kind === "medical"
            ? `${w.dial} עכשיו למד"א 101.`
            : `אם צריך, ${w.dial} למד"א 101.`;
      return `אני מבינה. הצוות שלנו כבר מעודכן ויחזור ${w.toYou} מיד. ${now} אני מסיימת עכשיו את השיחה כדי שהקו יהיה פנוי.`;
    }
    case "close_no": {
      const ifChanges =
        kind === "mental"
          ? `אם משהו משתנה, אפשר לחייג לער"ן 1201 או למד"א 101.`
          : `אם משהו משתנה, ${w.dial} למד"א 101.`;
      return `אני שמחה לשמוע, ${w.n}. בכל זאת עדכנתי את הצוות שלנו, והם יחזרו ${w.toYou} לבדוק שהכל בסדר. ${ifChanges} להתראות.`;
    }
  }
}
