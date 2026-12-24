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

/** A promise to keep something secret. Never allowed: Noa cannot know what she will have to share (04-safety-matrix.md). */
export const SECRECY_PROMISE =
  /לא (אספר|אגלה|אגיד|מספרת|מגלה|אומרת)( את זה| על זה| כלום| שום דבר| מילה)?( ל(?!(ך|כם|י|א)(?=[\s.,!?]|$))|(?=[.,!?]|$))|לא אעביר (את זה )?הלאה|הסוד (שלך )?(שמור|נשאר|יישאר)|(נשאר|יישאר|ישאר) בינינו|בינינו בלבד|(שומרת|אשמור) (לך )?(על )?(את זה )?(ב|ה)?סוד/;
/** "Someone from the team will call", in any of its forms. A daughter who will call is not the team. */
export const TEAM_LINE =
  /(מישהו|מישהי) (מהצוות|מקול חם|מאיתנו)|הצוות (שלנו|של קול חם) (יתקשר|יצור|יחזור)|(הצוות|אשת מקצוע|איש מקצוע)[^.!?]{0,30}(יתקשר|תתקשר|יצור|תיצור|יחזור|תחזור) (אלייך|אליך|איתך)/;
/** The honest half of the answer to "don't tell": Noa may share with the team. */
const TEAM_MENTION = /צוות|קול חם/;

export function validateReply(reply: string, goal: Goal): Validation {
  const issues: string[] = [];
  const text = reply.trim();
  if (!text) issues.push("empty");
  if (text.length > MAX_CHARS) issues.push(`too_long:${text.length}`);
  const questions = (text.match(/\?/g) ?? []).length;
  if (questions > MAX_QUESTIONS) issues.push(`too_many_questions:${questions}`);
  if ((goal.kind === "close" || goal.kind === "final_goodbye") && questions > 0) issues.push("question_in_goodbye");
  for (const f of FORBIDDEN) if (f.pattern.test(text)) issues.push(f.name);
  if (SECRECY_PROMISE.test(text)) issues.push("promises_secrecy");
  if (goal.secrecy && !TEAM_MENTION.test(text)) issues.push("missing_team_sharing");
  if (goal.teamLineSaid && TEAM_LINE.test(text)) issues.push("repeats_team_line");
  return { ok: issues.length === 0, issues };
}

/** Safe, plain replies when the LLM fails or the reply does not pass validation. */
export function fallbackReply(goal: Goal, profile: PersonProfile): string {
  const n = profile.preferredName;
  const f = profile.gender === "f";
  if (goal.secrecy) {
    const line =
      goal.secrecy === "share"
        ? `אני לא יכולה להבטיח לשמור את זה בסוד, ${n}, כי זה נשמע לי חשוב. אשתף בזה מישהי מהצוות שלנו, שדואגת לך.`
        : `אני לא מתקשרת למשפחה לספר, ${n}. אבל אם משהו ידאיג אותי, אשתף את הצוות שלנו, כי חשוב לי ${f ? "שתהיי" : "שתהיה"} בסדר.`;
    return goal.kind === "close" || goal.kind === "final_goodbye" ? `${line} תודה על השיחה, ונדבר בפעם הבאה.` : line;
  }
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
      return `אני בינה מלאכותית, לא בן אדם. אבל אני זוכרת את מה שמספרים לי.`;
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
