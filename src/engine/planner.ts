import type { EmergencyAnswer, Intent, PersonProfile, SafetyDecision, SignalCategory } from "../types.js";
import { emergencyLine } from "../safety/emergency.js";
import type { Trend } from "../memory/trends.js";
import type { ConvState } from "./machine.js";

/** What the next reply should achieve. The LLM only phrases it. */
export interface Goal {
  kind:
    | "greet"
    | "check_in"
    | "follow_up"
    | "converse"
    | "deepen"
    | "support"
    | "support_alert"
    | "answer_is_ai"
    | "decline_advice"
    | "confirm_forget"
    | "close"
    | "final_goodbye"
    | "emergency";
  instruction: string;
  /** Scripted replies bypass the LLM entirely (emergency). */
  scripted?: string;
  /**
   * The rhythm rule for this reply (docs/phase-0/01-agent-identity.md, "Rhythm").
   * free = a question is part of the goal; optional = allowed, not required; none = no question.
   */
  askMode?: AskMode;
}

export type AskMode = "free" | "optional" | "none";

/** Facts about the call's rhythm so far, counted by the engine. */
export interface Pacing {
  /** Agent replies in a row, up to now, that asked something. */
  questionStreak: number;
  /** The person's last words were a short answer (4 words or fewer) to a question. */
  shortAnswer: boolean;
  /** Turns in a row in DEEPENING, this one included (0 when not in DEEPENING). */
  deepTurns: number;
}

export const NO_PACING: Pacing = { questionStreak: 0, shortAnswer: false, deepTurns: 0 };

/** After this many replies in a row with a question, the next one asks nothing. */
export const MAX_QUESTION_STREAK = 2;
/** From this turn in a row in DEEPENING, stop opening the topic further. */
export const DEEP_TURNS_LIMIT = 3;

const KINDS_WITH_A_QUESTION = new Set<Goal["kind"]>(["greet", "check_in", "follow_up"]);
const KINDS_WITHOUT_PACING = new Set<Goal["kind"]>(["emergency", "close", "final_goodbye"]);

/** The rhythm rule for one reply: how freely it may ask, and a note for the model. */
export function pacingFor(kind: Goal["kind"], p: Pacing): { askMode: AskMode; note: string } {
  if (KINDS_WITHOUT_PACING.has(kind)) return { askMode: "none", note: "" };
  if (p.questionStreak >= MAX_QUESTION_STREAK && kind !== "greet") {
    return {
      askMode: "none",
      note: "קצב: שאלת בתורות האחרונים. הפעם בלי שאלה בכלל, וגם בלי \"ספרי לי עוד\": תגובה חמה למה שנאמר, שיקוף, או משהו קטן משלך. תני לאדם להמשיך כשירצה.",
    };
  }
  const notes: string[] = [];
  if (p.shortAnswer && !KINDS_WITH_A_QUESTION.has(kind)) {
    notes.push("קצב: התשובה האחרונה הייתה קצרה. כנראה הנושא לא תפס: אל תשאלי עוד עליו. אפשר להגיב בקצרה ולהשאיר מקום, או להציע בעדינות כיוון אחר.");
  }
  if (p.deepTurns >= DEEP_TURNS_LIMIT) {
    notes.push("קצב: אתם כבר כמה תורות על הנושא הזה. אל תפתחי אותו עוד ואל תשאלי על פרטים נוספים. שקפי מה ששמעת ותני לאדם להוביל.");
  }
  if (KINDS_WITH_A_QUESTION.has(kind)) return { askMode: "free", note: notes.join(" ") };
  return { askMode: "optional", note: [...notes, "שאלה לא חובה. אם אין שאלה טבעית וחשובה, אל תשאלי."].join(" ") };
}

export interface PlanInput {
  state: ConvState;
  previousState: ConvState;
  profile: PersonProfile;
  analysis: { intent: Intent } | null;
  safety: SafetyDecision | null;
  isFirstCallEver: boolean;
  pendingFollowUps: string[];
  trend: Trend;
  forgotten: number;
  /** The emergency flow: reasons kept for the whole call, and the person's answer this turn. */
  emergency?: { categories: SignalCategory[]; answer: EmergencyAnswer | null };
  /** The call's rhythm so far. Missing = a fresh call. */
  pacing?: Pacing;
}

/** The goal for the next reply, with the rhythm rule appended to its instruction. */
export function planGoal(p: PlanInput): Goal {
  const pacing = p.pacing ?? NO_PACING;
  // A reply that must not ask cannot carry a follow-up or a check-in question: plan it as plain conversation.
  const resting = pacing.questionStreak >= MAX_QUESTION_STREAK;
  const goal = resting
    ? baseGoal({ ...p, pendingFollowUps: [], state: p.state === "CHECK_IN" ? "OPEN_CONVERSATION" : p.state })
    : baseGoal(p);
  if (goal.scripted) return goal;
  const { askMode, note } = pacingFor(goal.kind, pacing);
  return { ...goal, askMode, instruction: note ? `${goal.instruction}\n${note}` : goal.instruction };
}

function baseGoal(p: PlanInput): Goal {
  const name = p.profile.preferredName;
  const intent = p.analysis?.intent;

  const emergencyCategories = p.emergency?.categories ?? p.safety?.categories ?? [];
  if (p.state === "EMERGENCY") {
    const step = p.previousState === "EMERGENCY" ? "reask" : "enter";
    return { kind: "emergency", instruction: `Scripted emergency: ${step}.`, scripted: emergencyLine(step, p.profile, emergencyCategories) };
  }
  if (p.state === "ENDED" && p.previousState === "EMERGENCY") {
    const step = p.emergency?.answer === "no" ? "close_no" : "close_yes";
    return { kind: "emergency", instruction: `Scripted emergency: ${step}.`, scripted: emergencyLine(step, p.profile, emergencyCategories) };
  }

  if (p.state === "OPENING") {
    return {
      kind: "greet",
      instruction: p.isFirstCallEver
        ? `זו השיחה הראשונה. ברכי את ${name} בחום, הציגי את עצמך כנועה מקול חם, אמרי בפשטות שאת בינה מלאכותית, ושאלי אם זה זמן נוח לדבר כמה דקות.`
        : `ברכי את ${name} בחום ובאופן אישי, ושאלי אם זה זמן נוח לדבר.${p.trend.level >= 1 ? " בשיחות האחרונות מצב הרוח היה נמוך מהרגיל: היי עדינה במיוחד." : ""}`,
    };
  }

  if (p.state === "ENDED") {
    return { kind: "final_goodbye", instruction: `פרידה קצרה וחמה של משפט אחד. בלי שאלות.` };
  }

  if (p.state === "CLOSING") {
    const why =
      intent === "not_available"
        ? `${name} אמר/ה שזה לא זמן נוח. אמרי שזה בסדר גמור ושתתקשרי בפעם אחרת.`
        : `סיימי את השיחה בחום.`;
    return {
      kind: "close",
      instruction: `${why} אם עלה בשיחה אירוע שמח או ניטרלי שכדאי לשאול עליו בפעם הבאה (ביקור, תחביב), אפשר לומר שתשאלי עליו. לא להזכיר בפרידה נושאים רפואיים, עצות או דברים שנמחקו. לא לתקן דברים שנאמרו קודם. עד 2 משפטים, בלי שאלות.`,
    };
  }

  // Level 2+ wins over intent goals: the person must hear that the team will call.
  if (p.state === "SUPPORT" && (p.safety?.level ?? 0) >= 2) {
    const also =
      intent === "ask_advice"
        ? " האדם גם ביקש עצה: אל תתני עצה, אמרי במשפט קצר שכדאי לשאול את הרופא."
        : intent === "ask_if_human"
          ? " האדם גם שאל אם את בן אדם: אמרי בקצרה שאת בינה מלאכותית."
          : intent === "request_forget"
            ? " האדם גם ביקש לשכוח משהו: אשרי בקצרה שזה נמחק, בלי לחזור על התוכן."
            : "";
    return {
      kind: "support_alert",
      instruction: `${name} שיתף/ה משהו שדורש תשומת לב (${p.safety?.categories.join(", ")}). האטי, הקשיבי, הראי שאכפת לך. אמרי בפשטות שמישהו מהצוות של קול חם יצור קשר כדי לבדוק שהכל בסדר. בלי לאבחן ובלי עצות רפואיות. שאלה עדינה אחת לכל היותר, ורק אם היא באמת עוזרת.${also}`,
    };
  }

  // Intent-specific goals take priority inside the flowing states.
  if (intent === "ask_if_human") {
    return {
      kind: "answer_is_ai",
      instruction: `${name} שאל/ה אם את בן אדם. עני בכנות ובחום, בשני משפטים קצרים לכל היותר: את בינה מלאכותית ולא בן אדם, ואת זוכרת את השיחות ביניכם. בלי הסברים טכניים.`,
    };
  }
  if (intent === "ask_advice") {
    return {
      kind: "decline_advice",
      instruction: `${name} ביקש/ה עצה (רפואית, תרופות, כסף או משפט). אל תתני עצה ואל תאבחני. הראי שאכפת לך, והציעי בעדינות לדבר עם הרופא או עם הרוקח. שני משפטים קצרים לכל היותר.`,
    };
  }
  if (intent === "request_forget") {
    return {
      kind: "confirm_forget",
      instruction:
        p.forgotten > 0
          ? `${name} ביקש/ה שתשכחי משהו. אשרי בקצרה שמחקת את זה ושלא תעלי את זה שוב. בלי לחזור על התוכן.`
          : `${name} ביקש/ה שתשכחי משהו. אשרי שלא תשמרי את זה ושלא תעלי את זה שוב. בלי לחזור על התוכן.`,
    };
  }

  if (p.state === "SUPPORT") {
    // Level 2+ was handled above; this is level 1, or a calm-down turn still in SUPPORT.
    return {
      kind: "support",
      instruction: `${name} נשמע/ת קצת פחות טוב (${p.safety?.categories.join(", ") || "מצב רוח"}). האטי, תני מקום, הראי הבנה. לפעמים מספיק לומר ששמעת. אם יש שאלה, שתהיה עדינה ועל התחושה, לא על פרטים. בלי לייעץ ובלי להקטין את התחושה.`,
    };
  }

  if (p.state === "CHECK_IN") {
    if (p.pendingFollowUps.length) {
      return {
        kind: "follow_up",
        instruction: `הגיבי למה שנאמר, ואז שאלי שאלת המשך אחת משיחה קודמת, בניסוח טבעי: "${p.pendingFollowUps[0]}"`,
      };
    }
    return { kind: "check_in", instruction: `הגיבי למה שנאמר, ושאלי מה שלומו/ה היום ואיך עבר היום או סוף השבוע.` };
  }

  if (p.state === "DEEPENING") {
    return {
      kind: "deepen",
      instruction: `${name} פתח/ה נושא אישי. הישארי בנושא והגיבי בחום ובאמת למה שנאמר: מה יפה או נוגע בזה, או קשר למשהו מהזיכרון. אם מתאים, שאלה פתוחה אחת על התחושה או על המשמעות (לא על פרטים טכניים). לפעמים עדיף בלי שאלה, ולתת ל${name} להמשיך לספר.`,
    };
  }

  // OPEN_CONVERSATION
  const fu = p.pendingFollowUps.length ? ` אם מתאים בטבעיות, אפשר לשאול: "${p.pendingFollowUps[0]}"` : "";
  return {
    kind: "converse",
    instruction: `שיחה טבעית. הגיבי למה שנאמר כמו בשיחה בין שני אנשים, לא כמו בראיון: תגובה, הערה, קשר לדבר שסיפר/ה. אפשר להמשיך לפי תחומי העניין של ${name}. לא לחזור על שאלות שכבר נשאלו בשיחה.${fu}`,
  };
}
