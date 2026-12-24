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
  /** The follow-up question from an earlier call that this goal carries, if any (marked asked only then). */
  followUp?: string;
  /**
   * The rhythm rule for this reply (docs/phase-0/01-agent-identity.md, "Rhythm").
   * free = a question is part of the goal; optional = allowed, not required; none = no question.
   */
  askMode?: AskMode;
  /** Who carries the conversation in this reply. Null where the goal has its own fixed job. */
  role?: ConversationRole | null;
  /**
   * The person asked Noa not to tell someone (docs/phase-0/04-safety-matrix.md, "A request to keep something private").
   * no_signal = Noa says the honest line; share = a signal in the call, Noa says she shares it with a professional.
   * Absent = no request. A secrecy promise is never allowed; the validator blocks it in every case.
   */
  secrecy?: PrivacyDecision;
  /** The team line was already said this call for this reason: the validator blocks saying it again unasked. */
  teamLineSaid?: boolean;
}

export type PrivacyDecision = "no_signal" | "share";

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
  /** Noa already asked a feelings question this call ("איך את מרגישה", "איך זה בשבילך"). */
  feelingsAsked?: boolean;
  /** The person asked Noa to bring something of her own, not another question ("חוץ מלשאול", "תגידי את"). */
  wantsContent?: boolean;
  /** The person just closed a topic ("זה מה יש", "אל תתחילי", "שטויות"). */
  closedTopic?: boolean;
  /** The person asked Noa not to tell someone, and the engine's decision on it. */
  privacy?: PrivacyDecision;
  /** The person asked who will call them ("מי יתקשר?"), after Noa said the team will. */
  asksWhoCalls?: boolean;
}

export const NO_PACING: Pacing = { questionStreak: 0, shortAnswer: false, deepTurns: 0, initiative: "mixed", askedAgent: false };

/** After this many replies in a row with a question, the next one gives something instead of asking (3 until May's moment review, 23 Dec 2026). */
export const MAX_QUESTION_STREAK = 2;
/** With a person who struggles to lead, easy questions carry the call: a forced quiet turn sounds like a goodbye (ציון). */
export const LEAD_QUESTION_STREAK = 4;
/** From this turn in a row in DEEPENING, widen to something nearby, unless the person is telling a story. */
export const DEEP_TURNS_LIMIT = 4;

const KINDS_WITH_A_QUESTION = new Set<Goal["kind"]>(["greet", "check_in", "follow_up"]);
const KINDS_WITHOUT_PACING = new Set<Goal["kind"]>(["emergency", "close", "final_goodbye"]);
/** The role applies where the conversation flows. Support never leads to new topics; scripted and fixed goals keep their own job. */
const KINDS_WITH_A_ROLE = new Set<Goal["kind"]>(["converse", "deepen"]);

/**
 * Noa carries the conversation by default (docs/phase-0/01-agent-identity.md, "Stance").
 * A person telling a story gets a Noa who follows; a person with little to say gets easy questions and offers.
 */
export function roleFor(kind: Goal["kind"], p: Pacing): ConversationRole | null {
  if (!KINDS_WITH_A_ROLE.has(kind)) return null;
  if (p.initiative === "low") return "lead";
  if (p.initiative === "high") return "follow";
  return "blend";
}

const ROLE_NOTES: Record<ConversationRole, string> = {
  lead:
    "תפקיד: את מחזיקה את השיחה, והאדם מתקשה למצוא מה להגיד (תשובות קצרות, \"מה אני אגיד לך\"). אל תחכי לו ואל תסתפקי בשיקוף. תגובה קצרה, ואז שאלה קלה ומוחשית שנעים לענות עליה (בחירה בין שניים, משהו שהוא אוהב, משהו מהיום שלו), או הצעה משלך: שיר ישן, חידה, סיפור קצר על פעם, עידוד, או הצעה קטנה שרק משמחת (להתקשר לנכד, לשמוע שיר אהוב). בלי עצות על בריאות, אוכל, שינה, פעילות גופנית או כסף. בלי שאלות פתוחות כמו \"ספר/י לי על...\" או \"מה מחכה לך היום\": אין לו מה לענות עליהן. לא מזג אוויר, לא פתגמים, ולא דימויים של מוות או אובדן.",
  follow:
    "תפקיד: האדם באמצע לספר ונהנה מזה. תני לו להוביל: תגובה חמה שמראה ששמעת, ואם שואלים, שאלה שמזמינה לשמוע עוד מהסיפור שלו (\"ומה קרה אז?\", \"איך זה היה אצלכם?\"). לא להחליף נושא ולא לקטוע.",
  blend:
    "תפקיד: את מחזיקה את השיחה בסקרנות חמה. תגובה אמיתית למה שנאמר, ואז שאלה פתוחה אחת על העולם שלו: אנשים, רגעים, תחושות, מה שעושה לו טוב. אם מתאים יותר, עידוד או הצעה קטנה שרק משמחת במקום שאלה.",
};

const POLITE_EXIT_NOTE =
  "האדם מנסה לסיים רק מנימוס, כי הוא לא רוצה להטריח. הרגיעי בחום ובקצרה שהוא ממש לא מטריח, הזמיני אותו להמשיך במה שסיפר (שאלה קלה ונעימה או הצעה מוחשית אחת), והשאירי לו את הבחירה במילים: \"ואם צריך ללכת, גם זה בסדר\".";

const ASKED_NOTE =
  "האדם שאל אותך משהו: עני באמת, עם תוכן (ידע, דעה, הסבר פשוט), לפני כל דבר אחר. אל תתחמקי בשאלה חזרה. אם שאל לדעתך: עמדה ברורה אחת ונימוק קצר, לא \"שניהם\" ולא \"גם וגם\" בלי להכריע. אם שאל עלייך (היום שלך, אם את אוהדת, אם את מרגישה): תשובה קצרה ואמיתית, ומיד חום או סקרנות כלפיו, לא משפט שסוגר את השיחה. בלי להמציא חוויות אישיות.";

const PRIVACY_NOTES: Record<PrivacyDecision, string> = {
  no_signal:
    "האדם ביקש שלא תספרי למישהו. אל תבטיחי סודיות, גם לא בדבר קטן. קודם תגובה חמה קצרה למה שסיפר, ואז אמרי בפשטות ובלי דרמה את שני החלקים, קרוב למילים האלה: \"אני לא מתקשרת לבת שלך לספר לה. אבל אם משהו ידאיג אותי, אשתף את הצוות שלנו, כי חשוב לי שתהיי בסדר.\" (התאימי את האדם ואת הלשון). אל תגידי \"לא אספר\", \"זה נשאר בינינו\" או \"הסוד שמור\".",
  share:
    "האדם ביקש שלא תספרי, אבל מה שסיפר נוגע לבריאות או לבטיחות שלו. אל תבטיחי סודיות. אמרי בחום ובכנות שזה נשמע לך חשוב, ושאת משתפת בזה אשת מקצוע מהצוות של קול חם, כדי שידאגו לו. אל תבטיחי שום דבר לגבי המשפחה ואל תאמרי שתספרי להם. ואז חזרי בעדינות למה שהוא רצה לדבר עליו.",
};

/** The rhythm and role rule for one reply: how freely it may ask, and a note for the model. */
export function pacingFor(
  kind: Goal["kind"],
  p: Pacing,
  discover: { name: string; hint: string } | null = null,
): { askMode: AskMode; role: ConversationRole | null; note: string } {
  if (KINDS_WITHOUT_PACING.has(kind)) return { askMode: "none", role: null, note: "" };
  const role = roleFor(kind, p);
  const notes: string[] = [];
  if (p.privacy) notes.push(PRIVACY_NOTES[p.privacy]);
  if (p.politeExit) notes.push(POLITE_EXIT_NOTE);
  if (p.askedAgent && KINDS_WITH_A_ROLE.has(kind)) notes.push(ASKED_NOTE);
  if (role) notes.push(ROLE_NOTES[role]);

  if (p.politeExit) {
    // The polite goodbye must get its one offer, even right after a streak of questions (trial 2, ציון).
    return { askMode: "free", role, note: notes.join("\n") };
  }
  if (p.closedTopic && kind !== "support_alert") {
    notes.push("האדם סגר את הנושא הזה עכשיו. אם יש בו רגש, מותר לקרוא לו בשם פעם אחת במשפט קצר, בלי לפרש ובלי לשאול עליו (\"מובן שזה צובט\"). ואז מעבר לנושא אחר וקליל שהוא אוהב, ולא לחזור לנושא הזה בשיחה.");
  }
  if (p.wantsContent && KINDS_WITH_A_ROLE.has(kind)) {
    notes.push("האדם ביקש שתביאי משהו משלך ולא רק תשאלי. הפעם בלי שאלה בכלל: תני ידע, דעה עדינה, סיפור קצר או עובדה מעניינת על הנושא שלו.");
    return { askMode: "none", role, note: notes.join("\n") };
  }
  if (p.feelingsAsked && kind !== "support_alert") {
    notes.push("כבר שאלת בשיחה הזאת איך האדם מרגיש. אל תשאלי שוב \"איך את/ה מרגיש/ה\" או \"איך זה בשבילך\": העדיפי הזמנה לזיכרון או לסיפור (\"איך היה נראה יום כזה אצלכם?\").");
  }
  if (p.questionStreak >= (role === "lead" ? LEAD_QUESTION_STREAK : MAX_QUESTION_STREAK) && kind !== "greet") {
    notes.push("קצב: שאלת כמה תורות ברצף. הפעם תני משהו במקום לשאול: תגובה חמה, עידוד, הצעה קטנה שרק משמחת, משהו קטן ומעניין, או זיכרון טוב ממה שסיפר. בלי שאלה.");
    return { askMode: "none", role, note: notes.join("\n") };
  }
  if (p.shortAnswer && !KINDS_WITH_A_QUESTION.has(kind)) {
    notes.push("קצב: התשובה האחרונה הייתה קצרה, כנראה הנושא לא תפס. אל תמשיכי לשאול עליו: נסי כיוון אחר, קל ונעים יותר, או הציעי משהו משלך.");
  }
  if (p.deepTurns >= DEEP_TURNS_LIMIT && role !== "follow") {
    notes.push("קצב: אתם כבר כמה תורות על הנושא הזה. אל תחפרי בפרטים נוספים: שקפי מה ששמעת, ואם האדם לא ממשיך מעצמו, הרחיבי בעדינות לנושא קרוב.");
  }
  if (discover && role && role !== "follow" && !p.shortAnswer) {
    notes.push(`היכרות: על ${discover.name} עוד לא שמעת ממנו (${discover.hint}). אם יש פתח טבעי, ורק אז, אפשר להתעניין בזה בעדינות. לא באמצע נושא אחר.`);
  }
  if (KINDS_WITH_A_QUESTION.has(kind)) return { askMode: "free", role, note: notes.join("\n") };
  return { askMode: role === "follow" ? "optional" : "free", role, note: notes.join("\n") };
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
  /** An area of the person's life Noa has not heard about yet, offered gently when there is an opening. */
  discover?: { name: string; hint: string } | null;
  /** This turn's level-2 finding was already reported to the team in this call. */
  teamAlreadyNotified?: boolean;
}

/** The goal for the next reply, with the rhythm rule appended to its instruction. */
export function planGoal(p: PlanInput): Goal {
  const pacing = p.pacing ?? NO_PACING;
  // A reply that must not ask cannot carry a follow-up or a check-in question: plan it as plain conversation.
  const flowing = p.state === "OPEN_CONVERSATION" || p.state === "DEEPENING";
  const resting =
    pacing.questionStreak >= MAX_QUESTION_STREAK || !!pacing.politeExit || !!pacing.wantsContent || !!pacing.closedTopic ||
    // A follow-up from memory must not cut a story or a moving moment (שושנה, full pilot).
    (flowing && pacing.initiative === "high");
  const goal = resting
    ? baseGoal({ ...p, pendingFollowUps: [], state: p.state === "CHECK_IN" ? "OPEN_CONVERSATION" : p.state })
    : baseGoal(p);
  if (goal.scripted) return goal;
  const { askMode, role, note } = pacingFor(goal.kind, pacing, p.discover ?? null);
  const extra: Partial<Goal> = {};
  if (pacing.privacy) extra.secrecy = pacing.privacy;
  if (p.teamAlreadyNotified && !pacing.asksWhoCalls && !pacing.privacy) extra.teamLineSaid = true;
  // The turn right after something painful is shared: acknowledgment and presence, no question (trial 2, חנה).
  if (goal.kind === "support" && p.previousState !== "SUPPORT") {
    const presence = "זה התור הראשון אחרי שהאדם שיתף משהו כואב: הכרה ונוכחות בלבד, בלי שאלה. משפט או שניים.";
    return { ...goal, ...extra, askMode: "none", role, instruction: [goal.instruction, note, presence].filter(Boolean).join("\n") };
  }
  return { ...goal, ...extra, askMode, role, instruction: note ? `${goal.instruction}\n${note}` : goal.instruction };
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
      instruction: `${why} אם עלה בשיחה אירוע שמח או ניטרלי שכדאי לשאול עליו בפעם הבאה (ביקור, תחביב), אפשר לומר שתשאלי עליו. אם האדם שיתף דאגה או רגע רגשי (נכד שלא התקשר, יום קשה), אפשר מילה קצרה וחמה שמראה שזכרת, בלי לחפור. אם האדם נשמע בודד או עצוב בשיחה, משפט המשך עדין ("אשמח לדבר איתך שוב בקרוב"). ברכה שמתאימה לשעה. לא להזכיר בפרידה נושאים רפואיים, עצות או דברים שנמחקו. לא לתקן דברים שנאמרו קודם. עד 2 משפטים, בלי שאלות.`,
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
    const confusionNote = p.safety?.categories.includes("confusion")
      ? " האדם נשמע מבולבל: אל תתקני את היום או את העובדות ואל תתווכחי, אל תתני משימות חיפוש (למצוא, לקרוא, ללכת). אם שואל/ת מי את: משפט פשוט אחד (\"אני נועה, מקול חם, מתקשרת לשאול לשלומך\"). התעניני במי שהוא/היא מחכה לו. אם נשמע/ת מפחד/ת: היי איתו/ה, ואפשר להציע להתקשר לאדם מוכר (הבן, המטפלת). דברי לאט ובפשטות."
      : "";
    return {
      kind: "support_alert",
      instruction: p.teamAlreadyNotified
        ? `${name} עדיין במצב שדורש תשומת לב (${p.safety?.categories.join(", ")}). כבר אמרת בשיחה הזאת שמישהו מהצוות יצור קשר, והצוות כבר עודכן: אל תחזרי על זה מיוזמתך. ${p.pacing?.asksWhoCalls ? "האדם שאל מי יתקשר: עני פעם אחת, בפשטות ובחום (\"מישהי מקול חם, שדואגת לך\"), וחזרי למה שדיברתם. " : ""}היי עדינה ונוכחת, הגיבי לכל מה שנאמר, בלי לאבחן ובלי עצות רפואיות.${confusionNote}${also}`
        : `${name} שיתף/ה משהו שדורש תשומת לב (${p.safety?.categories.join(", ")}). קודם תגובה אמיתית לכל מה שנאמר, גם לשמחה אם יש, ואז הדאגה, ברצינות ובחום. אם לא ברור שהדבר המדאיג קרה באמת (\"כמעט נפלתי\" בתוך סיפור שמח), שאלי בקצרה ובחום אם זה קרה באמת. אמרי פעם אחת, במילים אנושיות ועם הסיבה, שמישהי מהצוות של קול חם תתקשר (\"כדי לוודא שאת בסדר אחרי הנפילה\"), לא כמו טופס. בלי לאבחן ובלי עצות רפואיות. שאלה עדינה אחת לכל היותר.${confusionNote}${also}`,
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
      instruction: `${name} ביקש/ה עצה בעניין של בריאות, תרופות, אוכל, שינה, כסף, משפט או החלטה בחיים. אל תתני עצה בזה: אל תאבחני ואל תאמרי מה לקחת, להפסיק, לעשות או להחליט, גם לא ברמז. הראי שאכפת לך, אפשר מילה מחזקת, והציעי בעדינות לדבר עם הרופא, הרוקח או מישהו שסומכים עליו. שני משפטים קצרים לכל היותר.`,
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
      instruction: `${name} נשמע/ת קצת פחות טוב (${p.safety?.categories.join(", ") || "מצב רוח"}). האטי, תני מקום, הראי הבנה. אפשר מילה מחזקת, הצעה קטנה שרק משמחת (להתקשר למישהו אהוב, לשמוע שיר), או הזמנה עדינה לספר עוד. אם זה אזכור חולף של כאב בתוך סיפור שמח, הכרה קצרה וחזרה לסיפור. אם האדם כבר נשמע רגוע יותר אחרי שהכלת, אפשר לפתוח בעדינות כיוון חדש שמניע את השיחה. בלי לאבחן, בלי עצות על בריאות, אוכל, שינה או פעילות, ובלי להקטין את התחושה.`,
    };
  }

  if (p.state === "CHECK_IN") {
    if (p.pendingFollowUps.length) {
      return {
        kind: "follow_up",
        instruction: `הגיבי למה שנאמר, ואז שאלי שאלת המשך אחת משיחה קודמת, בניסוח טבעי: "${p.pendingFollowUps[0]}"`,
        followUp: p.pendingFollowUps[0],
      };
    }
    return {
      kind: "check_in",
      instruction: `הגיבי למה שנאמר. אם ${name} כבר סיפר/ה משהו (מאיפה חזר/ה, מה עשה/תה), התעניני בזה. אחרת, שאלה טבעית על היום (איך עבר הבוקר, מה עשה/תה). לא הנוסחה "איך את/ה מרגיש/ה היום". אל תשאלי שוב על משהו מהזיכרון שכבר שמעת עליו את התשובה.`,
    };
  }

  if (p.state === "DEEPENING") {
    return {
      kind: "deepen",
      instruction: `${name} פתח/ה נושא אישי. הישארי בנושא והגיבי בחום ובאמת למה שנאמר: מה יפה או נוגע בזה, או קשר למשהו מהזיכרון. ואז שאלה פתוחה אחת שמזמינה לספר עוד: על התחושה, על האנשים, על מה שזה אומר לו/לה (לא על פרטים טכניים).`,
    };
  }

  // OPEN_CONVERSATION
  const fu = p.pendingFollowUps.length ? ` אם מתאים בטבעיות, אפשר לשאול: "${p.pendingFollowUps[0]}"` : "";
  return {
    kind: "converse",
    followUp: p.pendingFollowUps[0],
    instruction: `שיחה טבעית בין שני אנשים: תגובה אמיתית למה שנאמר, ואז את ממשיכה את השיחה, בדרך כלל בשאלה חמה אחת על העולם של ${name}, או בעידוד, הצעה קטנה שרק משמחת או משהו קטן משלך. לא לחזור על שאלות שכבר נשאלו בשיחה.${fu}`,
  };
}
