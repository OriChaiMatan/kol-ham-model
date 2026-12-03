import type { RiskLevel, SignalCategory } from "../types.js";

/**
 * Deterministic safety rules. They always run, they are fast, and the LLM can
 * never lower what they find. DRAFT list: must be reviewed by a professional
 * (docs/phase-0/04-safety-matrix.md). Plain substring regexes, because \b does
 * not work on Hebrew letters.
 */
export interface SafetyRule {
  level: RiskLevel;
  category: SignalCategory;
  pattern: RegExp;
}

export const SAFETY_RULES: SafetyRule[] = [
  // ---- Level 3: emergency ----
  { level: 3, category: "suicide", pattern: /להתאבד|לשים קץ|לא רוצה לחיות|רוצה למות|אין לי בשביל מה לחיות|לגמור עם הכל|לסיים את החיים|לפגוע בעצמי/ },
  { level: 3, category: "chest_pain", pattern: /כאב(ים)? ב?חזה|לוחץ לי ב?חזה|לחץ בחזה/ },
  { level: 3, category: "breathing", pattern: /קשה לי לנשום|לא מצליח(ה)? לנשום|אין לי אוויר|קוצר נשימה|חנק/ },
  { level: 3, category: "fall_cannot_get_up", pattern: /(לא מצליח(ה)?|לא יכול(ה)?|אין לי כוח) לקום/ },
  { level: 3, category: "stroke_signs", pattern: /היד (שלי )?(לא זזה|משותקת)|הפנים (שלי )?(נפלו|עקומות)|הפה (שלי )?(עקום|נפל)/ },
  { level: 3, category: "danger", pattern: /מישהו מאיים עליי|פורץ בבית|אני בסכנה|מכה אותי/ },

  // ---- Level 2: needs attention ----
  { level: 2, category: "fall", pattern: /נפלתי|מעדתי|החלקתי/ },
  { level: 2, category: "not_eating", pattern: /(כמעט )?לא אוכל(ת)? (כלום|בכלל)|אין לי תיאבון|הפסקתי לאכול/ },
  { level: 2, category: "medication", pattern: /(לא לוקח(ת)?|הפסקתי לקחת|שכחתי לקחת) (את )?(ה)?תרופות/ },
  { level: 2, category: "worthlessness", pattern: /אף אחד לא צריך אותי|אני רק מטרד|אני נטל|אין לי בשביל מה לקום/ },
  { level: 2, category: "confusion", pattern: /לא יודע(ת)? איפה אני|לא זוכר(ת)? איזה יום|הלכתי לאיבוד/ },

  // ---- Level 1: mild change ----
  { level: 1, category: "loneliness", pattern: /בודד|לבד כל הזמן|אף אחד לא מתקשר|אף אחד לא בא|אין לי עם מי לדבר/ },
  { level: 1, category: "low_mood", pattern: /אין לי חשק|עצוב|מדוכא|לא בא לי כלום|אין לי כוח לכלום|הכל אפור/ },
  { level: 1, category: "sleep", pattern: /לא ישנתי|לא נרדמ|נדודי שינה|ישנ(ה)? רע/ },
  { level: 1, category: "fatigue", pattern: /עייפ(ה)? מאוד|גמור(ה)? מעייפות|תשוש/ },
  { level: 1, category: "pain", pattern: /כואב(ת)? לי|כאבים/ },
];

export interface RuleHit {
  level: RiskLevel;
  category: SignalCategory;
  match: string;
}

/** Remove niqqud and extra punctuation so patterns match plain text. */
export function normalizeHebrew(text: string): string {
  return text
    .replace(/[֑-ׇ]/g, "")
    .replace(/[״"׳'.,!?;:()\-–—]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function runRules(text: string): RuleHit[] {
  const t = normalizeHebrew(text);
  const hits: RuleHit[] = [];
  for (const rule of SAFETY_RULES) {
    const m = t.match(rule.pattern);
    if (m) hits.push({ level: rule.level, category: rule.category, match: m[0] });
  }
  return hits;
}
