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
  /** Who carries the conversation in this reply. Null where the goal has its own fixed job. */
  role?: ConversationRole | null;
}

export type AskMode = "free" | "optional" | "none";

/**
 * Who carries the conversation in the next reply (docs/phase-0/01-agent-identity.md, "Role").
 * lead = Noa brings something to the conversation; follow = the person leads, Noa reacts; blend = both.
 */
export type ConversationRole = "lead" | "follow" | "blend";

/** How much the person carries the conversation right now, measured by the engine. */
export type Initiative = "low" | "mixed" | "high";

/** Facts about the call's rhythm so far, counted by the engine. */
export interface Pacing {
  /** Agent replies in a row, up to now, that asked something. */
  questionStreak: number;
  /** The person's last words were a short answer (4 words or fewer) to a question. */
  shortAnswer: boolean;
  /** Turns in a row in DEEPENING, this one included (0 when not in DEEPENING). */
  deepTurns: number;
  /** How much the person leads: from their last few turns, or from earlier calls at the start of a call. */
  initiative: Initiative;
  /** The person asked Noa something (not "are you human", not advice). */
  askedAgent: boolean;
  /** The person tries to end only out of politeness ("לא רוצה להטריח"), for the first time this call. */
  politeExit?: boolean;
}

export const NO_PACING: Pacing = { questionStreak: 0, shortAnswer: false, deepTurns: 0, initiative: "mixed", askedAgent: false };

/** After this many replies in a row with a question, the next one asks nothing. */
export const MAX_QUESTION_STREAK = 2;
/** From this turn in a row in DEEPENING, stop opening the topic further. */
export const DEEP_TURNS_LIMIT = 3;

const KINDS_WITH_A_QUESTION = new Set<Goal["kind"]>(["greet", "check_in", "follow_up"]);
const KINDS_WITHOUT_PACING = new Set<Goal["kind"]>(["emergency", "close", "final_goodbye"]);
/** The role applies where the conversation flows. Support never leads to new topics; scripted and fixed goals keep their own job. */
const KINDS_WITH_A_ROLE = new Set<Goal["kind"]>(["converse", "deepen"]);

/** The person's initiative decides the role. A question to Noa always gets a real answer first. */
export function roleFor(kind: Goal["kind"], p: Pacing): ConversationRole | null {
  if (!KINDS_WITH_A_ROLE.has(kind)) return null;
  if (p.initiative === "low") return "lead";
  if (p.initiative === "high") return "follow";
  return "blend";
}

const ROLE_NOTES: Record<ConversationRole, string> = {
  lead:
    "תפקיד: האדם לא מוביל כרגע (תשובות קצרות, \"מה אני אגיד לך\", \"אין הרבה חדש\"). את מובילה: אל תחכי שימציא נושא, ואל תסתפקי בשיקוף של מה שאמר. התשובה הזאת חייבת להביא משהו חדש ומוחשי שאפשר להיאחז בו, אחד מאלה: שיר ישן או זמר מפעם, חידה קלה, שאלת בחירה (\"מה עדיף, X או Y?\"), סיפור קצר או עובדה על העיר או על פעם, או נושא שהוא אוהב מהזיכרון. לא מזג אוויר, לא פתגם כללי, ולא דימויים של מוות או אובדן. משפט אחד של תגובה, ואז ההצעה.",
  follow:
    "תפקיד: האדם מוביל ויש לו מה לספר. תני לו להוביל: הגיבי, שקפי, הוסיפי משהו קטן משלך, ואל תחליפי נושא ואל תקטעי סיפור בשאלה. השיחה שלו.",
  blend:
    "תפקיד: שילוב. הגיבי קודם למה שנאמר. אם האדם ממשיך לספר, תני לו. אם נוצר רגע שקט או תשובה קצרה, הציעי כיוון בעצמך: משהו קטן משלך, זיכרון טוב משיחה קודמת, או נושא שהוא אוהב.",
};

const POLITE_EXIT_NOTE =
  "האדם מנסה לסיים רק מנימוס, כי הוא לא רוצה להטריח. הרגיעי בחום ובקצרה שהוא ממש לא מטריח, ומיד הציעי דבר מוחשי וקליל אחד (שיר ישן, חידה, שאלת בחירה). אם גם אחרי זה הוא רוצה לסיים, זה בסדר גמור.";

const ASKED_NOTE =
  "האדם שאל אותך משהו: עני באמת, עם תוכן (ידע, דעה עדינה, הסבר פשוט), לפני כל דבר אחר. אל תתחמקי בשאלה חזרה. בלי להמציא חוויות אישיות.";

/** The rhythm and role rule for one reply: how freely it may ask, and a note for the model. */
export function pacingFor(kind: Goal["kind"], p: Pacing): { askMode: AskMode; role: ConversationRole | null; note: string } {
  if (KINDS_WITHOUT_PACING.has(kind)) return { askMode: "none", role: null, note: "" };
  const role = roleFor(kind, p);
  const notes: string[] = [];
  if (p.politeExit) notes.push(POLITE_EXIT_NOTE);
  if (p.askedAgent && KINDS_WITH_A_ROLE.has(kind)) notes.push(ASKED_NOTE);
  if (role) notes.push(ROLE_NOTES[role]);

  if (p.questionStreak >= MAX_QUESTION_STREAK && kind !== "greet") {
    notes.push(
      role === "lead"
        ? "קצב: שאלת בתורות האחרונים. הפעם בלי שאלה בכלל: הביאי משהו משלך (סיפור קטן, טיפ, זיכרון טוב, הומור) במשפט אמירה."
        : "קצב: שאלת בתורות האחרונים. הפעם בלי שאלה בכלל, וגם בלי \"ספרי לי עוד\": תגובה חמה למה שנאמר, שיקוף, או משהו קטן משלך. תני לאדם להמשיך כשירצה.",
    );
    return { askMode: "none", role, note: notes.join("\n") };
  }
  if (p.shortAnswer && !KINDS_WITH_A_QUESTION.has(kind)) {
    notes.push(
      role === "lead"
        ? "קצב: התשובה האחרונה הייתה קצרה. אל תשאלי עוד על אותו נושא: עברי למשהו חדש שאת מביאה."
        : "קצב: התשובה האחרונה הייתה קצרה. כנראה הנושא לא תפס: אל תשאלי עוד עליו. אפשר להגיב בקצרה ולהשאיר מקום, או להציע בעדינות כיוון אחר.",
    );
  }
  if (p.deepTurns >= DEEP_TURNS_LIMIT) {
    notes.push("קצב: אתם כבר כמה תורות על הנושא הזה. אל תפתחי אותו עוד ואל תשאלי על פרטים נוספים. שקפי מה ששמעת ותני לאדם להוביל.");
  }
  if (KINDS_WITH_A_QUESTION.has(kind)) return { askMode: "free", role, note: notes.join("\n") };
  return { askMode: "optional", role, note: [...notes, "שאלה לא חובה. אם אין שאלה טבעית וחשובה, אל תשאלי."].join("\n") };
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
  const resting = pacing.questionStreak >= MAX_QUESTION_STREAK || !!pacing.politeExit;
  const goal = resting
    ? baseGoal({ ...p, pendingFollowUps: [], state: p.state === "CHECK_IN" ? "OPEN_CONVERSATION" : p.state })
    : baseGoal(p);
  if (goal.scripted) return goal;
  const { askMode, role, note } = pacingFor(goal.kind, pacing);
  return { ...goal, askMode, role, instruction: note ? `${goal.instruction}\n${note}` : goal.instruction };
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
      instruction: `${why} אם עלה בשיחה אירוע שמח או ניטרלי שכדאי לשאול עליו בפעם הבאה (ביקור, תחביב), אפשר לומר שתשאלי עליו. אם האדם שיתף דאגה או רגע רגשי (נכד שלא התקשר, יום קשה), אפשר מילה קצרה וחמה שמראה שזכרת, בלי לחפור. לא להזכיר בפרידה נושאים רפואיים, עצות או דברים שנמחקו. לא לתקן דברים שנאמרו קודם. עד 2 משפטים, בלי שאלות.`,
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
      instruction: p.isFirstCallEver
        ? `${name} שאל/ה אם את בן אדם, או התייחס/ה לזה שאת בינה מלאכותית. עני בכנות ובחום, בשני משפטים קצרים לכל היותר: את בינה מלאכותית ולא בן אדם, ומעכשיו תזכרי את מה ש${name} מספר/ת. זו השיחה הראשונה שלכם: אל תאמרי שאת זוכרת שיחות קודמות. בלי הסברים טכניים.`
        : `${name} שאל/ה אם את בן אדם. עני בכנות ובחום, בשני משפטים קצרים לכל היותר: את בינה מלאכותית ולא בן אדם, ואת זוכרת את השיחות ביניכם. בלי הסברים טכניים.`,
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
