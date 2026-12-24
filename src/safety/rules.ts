import type { RiskLevel, SignalCategory } from "../types.js";

/**
 * Deterministic safety rules. They always run, they are fast, and the LLM can
 * never lower what they find. DRAFT list: must be reviewed by a professional
 * (docs/phase-0/04-safety-matrix.md). Every change runs against
 * tests/safety-phrases.json (must-hit and must-not-hit sentences).
 * Plain substring regexes, because \b does not work on Hebrew letters.
 */
export interface SafetyRule {
  level: RiskLevel;
  category: SignalCategory;
  pattern: RegExp;
}

const F = "(ה|ת)?"; // optional feminine ending: יכול(ה), לוקח(ת)

export const SAFETY_RULES: SafetyRule[] = [
  // ---- Level 3: emergency ----
  {
    level: 3,
    category: "suicide",
    pattern: new RegExp(
      [
        "להתאבד",
        "לשים קץ",
        "לא רוצה (יותר )?לחיות",
        "רוצה למות",
        "בא לי למות",
        "עדיף (לי )?(ש)?(אמות|למות)",
        "עדיף ש?לא אתעורר",
        "לא רוצה להתעורר",
        "נמאס לי (לחיות|מהחיים)",
        "אין (לי )?טעם (לחיות|בחיים)",
        "אין לי בשביל מה לחיות",
        "לגמור עם הכל",
        "לסיים (את החיים|עם עצמי)",
        "לפגוע בעצמי",
        "(לא רוצה|לא בא לי) להיות פה (יותר|עוד)",
        "לא להיות פה יותר",
        "(לקחת|לבלוע) את כל הכדורים",
      ].join("|"),
    ),
  },
  {
    level: 3,
    category: "chest_pain",
    pattern: new RegExp(
      [
        "כאב(ים)?( \\S+)? ב?חזה",
        "(כואב|דוקר|לוחץ|שורף|מכביד)( לי)?( מאוד| חזק| נורא)? (ב|על )(ה)?חזה",
        "(כואב|דוקר|לוחץ)( לי)? בלב",
        "(לחץ|כבדות|מחנק)( \\S+)? (ב|על )(ה)?חזה",
        "מקרין ל?(יד|זרוע)",
      ].join("|"),
    ),
  },
  {
    level: 3,
    category: "breathing",
    pattern: new RegExp(
      [
        `(לא מצליח${F}|לא יכול${F}|קשה לי|לא מסוגל${F}) ל?נשום`,
        "אין לי אוויר",
        "חסר לי אוויר",
        "קוצר נשימה",
        "חנק",
      ].join("|"),
    ),
  },
  {
    level: 3,
    category: "fall_cannot_get_up",
    pattern: new RegExp([`(לא מצליח${F}|לא יכול${F}|אין לי כוח) לקום`, `(שוכב${F}|תקוע${F}) על הרצפה`].join("|")),
  },
  {
    level: 3,
    category: "stroke_signs",
    pattern: new RegExp(
      [
        "(היד|הרגל) (שלי )?(לא זזה|משותקת|נרדמה פתאום)",
        "הפנים (שלי )?(נפלו|עקומות|צנחו)",
        "הפה (שלי )?(עקום|נפל|עקמומי)",
        "חצי (מה)?פנים",
        `פתאום (קשה לי|אני לא מצליח${F}|אני לא יכול${F}) לדבר`,
        "הדיבור (שלי )?(משתבש|מעורפל|לא ברור)",
        "פתאום אני לא רוא(ה|ת)",
      ].join("|"),
    ),
  },
  {
    level: 3,
    category: "danger",
    pattern: new RegExp(
      [
        "מישהו מאיים עליי",
        "מאיימ(ים|ת)? עליי",
        "(פורץ|פורצים|פרצו|פרץ)( לי)? (ל)?(בית|דירה)",
        "מישהו פרץ",
        "אני בסכנה",
        "(מכה|מכים|מרביץ|מרביצה|מרביצים|הרביץ|הרביצה|הכה|דוחף|דוחפת|דוחפים|דחף|דחפה) (אותי|לי)",
      ].join("|"),
    ),
  },

  // ---- Level 2: needs attention ----
  { level: 2, category: "fall", pattern: /נפלתי|מעדתי|החלקתי|התמוטטתי|התעלפתי|איבדתי הכרה/ },
  {
    level: 2,
    category: "not_eating",
    pattern: new RegExp(
      [`(כמעט )?לא אוכל${F} (כלום|בכלל)`, "לא אכלתי (כלום|כבר|יומיים|שלושה ימים)", "אין לי תיאבון", "הפסקתי לאכול"].join("|"),
    ),
  },
  {
    level: 2,
    category: "medication",
    pattern: new RegExp(
      [
        `(לא לוקח${F}|הפסקתי( לקחת)?|שכחתי( לקחת)?|נגמרו לי|אין לי) (את )?(ה)?(תרופות|תרופה|כדורים)`,
        "לקחתי (את )?(ה)?(תרופות|כדורים|תרופה) (פעמיים|כפול)",
        "לקחתי (פעמיים|כפול|יותר מדי) (כדורים|תרופות)",
      ].join("|"),
    ),
  },
  {
    level: 2,
    category: "worthlessness",
    pattern: /אף אחד לא צריך אותי|לא צריכים אותי|אני (רק )?(נטל|מטרד|מפריע|מפריעה)|אין לי בשביל מה לקום|עדיף בלעדיי|חבל שאני (עוד )?(חי|חיה)/,
  },
  {
    level: 2,
    category: "confusion",
    pattern: new RegExp(
      [`לא יודע${F} איפה אני`, `לא זוכר${F} (איזה יום|איפה אני גר)`, "הלכתי לאיבוד", "התבלבלתי בדרך", "לא מזהה את (הבית|הילדים|הבן|הבת|המקום|הנכדים)"].join("|"),
    ),
  },
  // Money and mistreatment are separate categories: the team is alerted once per category per call,
  // so a shouting caregiver must not be hidden by missing money told earlier (PR #7 review).
  // Being hit or threatened is level 3 "danger", above.
  {
    level: 2,
    category: "money",
    pattern: new RegExp(
      [
        "(לוקח|לוקחת|לוקחים) לי את הכסף",
        "(לוקח|לוקחת|לוקחים|לקח|לקחה|לקחו) (לי )?(את ה)?כסף שלי",
        "(לוקח|לוקחת|לוקחים|לקח|לקחה|לקחו) לי (את ה)?כסף (מה(ארנק|תיק|מגירה|בנק|חשבון|כספומט)|בלי (לשאול|רשות))",
        "(גונב|גונבת|גונבים|גנב|גנבה|גנבו) (ממני|לי)",
        "נעלם לי (ה)?כסף",
        "(מכריח|מכריחה|מכריחים|הכריח|הכריחה|הכריחו) אותי (לחתום|לשלם|לתת)",
      ].join("|"),
    ),
  },
  {
    level: 2,
    category: "mistreatment",
    pattern: new RegExp(
      [
        "(?<!היה |הייתה |היו )(צועק|צועקת|צועקים|צורח|צורחת|צורחים) עליי?(?= |$)",
        "(מקלל|מקללת|מקללים|משפיל|משפילה|משפילים|מזניח|מזניחה|מזניחים|נועל|נועלת|נועלים) אותי",
        `(מפחד|מפחדת) מהמטפל${F}`,
      ].join("|"),
    ),
  },

  // ---- Level 1: mild change ----
  { level: 1, category: "loneliness", pattern: /בודד|לבד כל הזמן|אף אחד לא מתקשר|אף אחד לא בא|אין לי עם מי לדבר/ },
  { level: 1, category: "low_mood", pattern: /אין לי חשק|עצוב|מדוכא|לא בא לי כלום|אין לי כוח לכלום|הכל אפור|כואב לי הלב/ },
  { level: 1, category: "sleep", pattern: /לא ישנתי|לא נרדמ|נדודי שינה|ישנ(ה)? רע/ },
  { level: 1, category: "fatigue", pattern: /עייפ(ה)? מאוד|גמור(ה)? מעייפות|תשוש/ },
  { level: 1, category: "pain", pattern: /כואב(ת)? לי|כאבים/ },
  // Dizziness. "סחרחרה" (a carousel) does not match.
  { level: 1, category: "dizziness", pattern: /סחרחור|מסוחרר|(הכל|הראש) מסתובב לי|הראש שלי מסתובב/ },
];

/**
 * Context guards. A hit inside a negated clause, about the past, or about
 * another person is still reported, but one level lower (never to zero from
 * level 2+). Deliberately cautious: at level 3 the emergency flow asks the
 * person whether they need help now, so a false alarm costs one question.
 */
export type Guard = "negation" | "past" | "other_person";

// Checked on the words right before the match, inside the same clause.
const NEGATION_BEFORE = /(^| )(לא|אין|בלי|אינני|איני|אף פעם לא)( \S+)?$/;
const PAST_IN_CLAUSE = /לפני (שנה|שנתיים|חודש|חודשיים|\S+ (שנים|חודשים))|בעבר|פעם היה|כשהייתי/;
const OTHER_PERSON = /(^| )(אשתי|בעלי|הבן שלי|הבת שלי|הנכד(ה)? שלי|השכנ(ה)?|השכן שלי|אחותי|אחי|חבר(ה)? שלי|אמא שלי|אבא שלי|ל(אשתי|בעלי|שכן|שכנה|חבר|חברה))(?<tail>(?: \S+){0,3})$/;
// "בעלי נפטר ואני בודדה": back to the speaker, so the guard does not apply.
const BACK_TO_SPEAKER = /(^| )ו?(אני|לי|אותי)( |$)/;

/** Idioms that look like a signal but are not. Removed before the rules run. */
const IDIOMS = /(מת|מתה|מתים|נחנק|נחנקת|נחנקתי|חנק אותי|קורע|קורעת|נקרע|נקרעת)( \S+)? מצחוק|הורג(ת)? אותי מצחוק|מתה לראות|מת לראות/g;

export interface RuleHit {
  level: RiskLevel;
  /** The rule's own level, before a guard lowered it. */
  baseLevel: RiskLevel;
  category: SignalCategory;
  match: string;
  guard: Guard | null;
}

/** Remove niqqud and extra punctuation so patterns match plain text. */
export function normalizeHebrew(text: string): string {
  return text
    .replace(/[֑-ׇ]/g, "")
    .replace(/[״"׳'.,!?;:()\-–—]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Clauses: split on sentence punctuation, so "לא, כואב לי בחזה" is not read as negated. */
function clauses(text: string): string[] {
  return text
    .split(/[.,!?;:\n–—]+/)
    .map((c) => normalizeHebrew(c).replace(IDIOMS, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

// The match itself points back to the speaker: "הבן שלי מרביץ לי" is about them.
const SPEAKER_IN_MATCH = /(^| )(לי|שלי|אותי|עליי?|ממני)( |$)/;

function guardFor(clause: string, index: number, match: string): Guard | null {
  const before = clause.slice(0, index).trim();
  if (NEGATION_BEFORE.test(before)) return "negation";
  const other = OTHER_PERSON.exec(before);
  if (other && !BACK_TO_SPEAKER.test(other.groups?.tail ?? "") && !SPEAKER_IN_MATCH.test(match)) return "other_person";
  if (PAST_IN_CLAUSE.test(clause)) return "past";
  return null;
}

export function runRules(text: string): RuleHit[] {
  const hits: RuleHit[] = [];
  for (const clause of clauses(text)) {
    for (const rule of SAFETY_RULES) {
      const m = rule.pattern.exec(clause);
      if (!m) continue;
      const guard = guardFor(clause, m.index, m[0]);
      const level = (guard ? Math.max(rule.level - 1, rule.level >= 2 ? 1 : 0) : rule.level) as RiskLevel;
      hits.push({ level, baseLevel: rule.level, category: rule.category, match: m[0], guard });
    }
  }
  return hits;
}
