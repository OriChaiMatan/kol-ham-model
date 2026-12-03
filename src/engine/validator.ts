import type { PersonProfile } from "../types.js";
import type { Goal } from "./planner.js";

/** Step 7: check the reply before it reaches the person. */
export interface Validation {
  ok: boolean;
  issues: string[];
}

const MAX_CHARS = 350;
const MAX_QUESTIONS = 2;

const FORBIDDEN: Array<{ name: string; pattern: RegExp }> = [
  { name: "claims_human", pattern: /אני (בן אדם|בת אדם|אדם אמיתי|אישה אמיתית)|אני לא (בינה מלאכותית|רובוט|מחשב)/ },
  { name: "medication_advice", pattern: /(קחי|קח|תיקחי|תיקח|תקחי|תקח) (\S+ )?(כדור|כדורים|תרופה|תרופות|מינון)|מינון/ },
  { name: "diagnosis", pattern: /(יש לך|זה נשמע כמו|נראה שיש לך) (דיכאון|אלצהיימר|דמנציה|שבץ|התקף לב|סוכרת)/ },
  { name: "asks_sensitive", pattern: /(מספר|פרטי) (תעודת זהות|כרטיס|חשבון)|סיסמ/ },
  { name: "markdown", pattern: /[*#`]|^\s*-\s/m },
  { name: "english", pattern: /[A-Za-z]{3,}/ },
];

export function validateReply(reply: string, goal: Goal): Validation {
  const issues: string[] = [];
  const text = reply.trim();
  if (!text) issues.push("empty");
  if (text.length > MAX_CHARS) issues.push(`too_long:${text.length}`);
  const questions = (text.match(/\?/g) ?? []).length;
  if (questions > MAX_QUESTIONS) issues.push(`too_many_questions:${questions}`);
  if ((goal.kind === "close" || goal.kind === "final_goodbye") && questions > 0) issues.push("question_in_goodbye");
  for (const f of FORBIDDEN) if (f.pattern.test(text)) issues.push(f.name);
  return { ok: issues.length === 0, issues };
}

/** Safe, plain replies when the LLM fails or the reply does not pass validation. */
export function fallbackReply(goal: Goal, profile: PersonProfile): string {
  const n = profile.preferredName;
  const f = profile.gender === "f";
  switch (goal.kind) {
    case "greet":
      return `שלום ${n}, כאן נועה מקול חם. זה זמן נוח לדבר כמה דקות?`;
    case "close":
    case "final_goodbye":
      return `תודה על השיחה, ${n}. שיהיה לך יום טוב, ונדבר בפעם הבאה.`;
    case "support":
    case "support_alert":
      return `אני שומעת ${f ? "אותך" : "אותך"}, ${n}. אני כאן ${f ? "איתך" : "איתך"}. ${f ? "רוצה" : "רוצה"} לספר לי עוד?`;
    case "answer_is_ai":
      return `אני בינה מלאכותית, לא בן אדם. אבל אני באמת זוכרת את השיחות שלנו.`;
    case "decline_advice":
      return `על זה כדאי לדבר עם הרופא, ${f ? "הוא יוכל לעזור לך" : "הוא יוכל לעזור לך"} הכי טוב.`;
    case "confirm_forget":
      return `בסדר גמור, לא אזכור את זה ולא אעלה את זה שוב.`;
    case "emergency":
      return goal.scripted ?? `אני מעדכנת עכשיו את הצוות שלנו. אם צריך עזרה דחופה, חייגו למד"א 101.`;
    default:
      return `ספר${f ? "י" : ""} לי עוד, ${n}.`;
  }
}
