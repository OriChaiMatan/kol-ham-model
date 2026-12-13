import { afterEach, describe, expect, it } from "vitest";
import { LEAD_QUESTION_STREAK, MAX_QUESTION_STREAK, pacingFor, planGoal, type Initiative, type PlanInput } from "../src/engine/planner.js";
import { measureInitiative, readTurn } from "../src/engine/initiative.js";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PERSONAS_DIR } from "../src/config.js";
import { ConversationEngine } from "../src/engine/conversation.js";
import { MockAdapter } from "../src/llm/mock.js";
import { JsonFileStore } from "../src/memory/store.js";
import { MemoryAlertSink } from "../src/safety/engine.js";
import { dropTrailingQuestion } from "../src/engine/style.js";
import { callMetrics } from "../src/sim/metrics.js";
import type { SimTurn } from "../src/sim/types.js";

const profile = { id: "t", name: "רחל לוי", preferredName: "רחל", gender: "f" as const };
const base: PlanInput = {
  state: "OPEN_CONVERSATION",
  previousState: "OPEN_CONVERSATION",
  profile,
  analysis: { intent: "share_neutral" },
  safety: null,
  isFirstCallEver: false,
  pendingFollowUps: [],
  trend: { level: 0, reason: null } as never,
  forgotten: 0,
};
const pace = (questionStreak: number, shortAnswer = false, deepTurns = 0, initiative: Initiative = "mixed", askedAgent = false) => ({ questionStreak, shortAnswer, deepTurns, initiative, askedAgent });

describe("rhythm (pacing)", () => {
  it("Noa carries open conversation with a question by default", () => {
    const g = planGoal({ ...base, pacing: pace(0) });
    expect(g.askMode).toBe("free");
    expect(g.instruction).toContain("שאלה פתוחה אחת");
  });
  it("a person telling a story gets an optional question that invites more", () => {
    const g = planGoal({ ...base, pacing: pace(0, false, 0, "high") });
    expect(g.askMode).toBe("optional");
    expect(g.instruction).toContain("ומה קרה אז");
  });

  it(`after ${MAX_QUESTION_STREAK} replies with a question, the next asks nothing`, () => {
    const g = planGoal({ ...base, pacing: pace(MAX_QUESTION_STREAK) });
    expect(g.askMode).toBe("none");
    expect(g.instruction).toContain("בלי שאלה");
  });

  it("a resting turn drops the follow-up and the check-in question", () => {
    const g = planGoal({ ...base, state: "CHECK_IN", pendingFollowUps: ["איך היה הביקור?"], pacing: pace(MAX_QUESTION_STREAK) });
    expect(g.kind).toBe("converse");
    expect(g.askMode).toBe("none");
    expect(g.instruction).not.toContain("איך היה הביקור");
  });

  it("check-in and follow-up keep their question when the streak is short", () => {
    const g = planGoal({ ...base, state: "CHECK_IN", pendingFollowUps: ["איך היה הביקור?"], pacing: pace(1) });
    expect(g.kind).toBe("follow_up");
    expect(g.askMode).toBe("free");
  });

  it("a short answer warns off the same thread", () => {
    expect(pacingFor("converse", pace(1, true)).note).toContain("התשובה האחרונה הייתה קצרה");
  });

  it("deep threads widen from the 4th turn, unless the person is telling a story", () => {
    expect(pacingFor("deepen", pace(0, false, 4)).note).toContain("אל תחפרי");
    expect(pacingFor("deepen", pace(0, false, 3)).note).not.toContain("אל תחפרי");
    expect(pacingFor("deepen", pace(0, false, 5, "high")).note).not.toContain("אל תחפרי");
  });
  it("offers one unknown area of life, gently, and not to a storyteller", () => {
    const area = { name: "חברים ושכנים", hint: "חברים, שכנים" };
    expect(pacingFor("converse", pace(0), area).note).toContain("היכרות: על חברים ושכנים");
    expect(pacingFor("converse", pace(0, false, 0, "high"), area).note).not.toContain("היכרות");
    expect(pacingFor("support", pace(0), area).note).not.toContain("היכרות");
  });

  it("emergency stays scripted, untouched by pacing", () => {
    const g = planGoal({ ...base, state: "EMERGENCY", previousState: "OPEN_CONVERSATION", safety: { level: 3, ruleLevel: 3, llmLevel: 3, source: "rules", reasons: [], categories: ["chest_pain"] }, pacing: pace(5) });
    expect(g.scripted).toBeTruthy();
    expect(g.askMode).toBeUndefined();
  });
});

describe("role: lead or follow", () => {
  it("a person who does not lead gets a Noa who leads", () => {
    const g = planGoal({ ...base, pacing: pace(0, false, 0, "low") });
    expect(g.role).toBe("lead");
    expect(g.instruction).toContain("שאלה קלה ומוחשית");
  });
  it("a person who leads gets a Noa who follows", () => {
    const g = planGoal({ ...base, state: "DEEPENING", pacing: pace(0, false, 0, "high") });
    expect(g.role).toBe("follow");
    expect(g.instruction).toContain("תני לו להוביל");
  });
  it("mixed initiative blends", () => {
    expect(planGoal({ ...base, pacing: pace(0) }).role).toBe("blend");
  });
  it("after a streak of questions, Noa gives something instead of asking", () => {
    expect(planGoal({ ...base, pacing: pace(MAX_QUESTION_STREAK, false, 0, "low") }).askMode).not.toBe("none");
    const g = planGoal({ ...base, pacing: pace(LEAD_QUESTION_STREAK, false, 0, "low") });
    expect(g.askMode).toBe("none");
    expect(g.instruction).toContain("תני משהו במקום לשאול");
  });
  it("a question to Noa gets a real answer first", () => {
    expect(pacingFor("converse", pace(0, false, 0, "mixed", true)).note).toContain("עני באמת");
  });
  it("support and fixed goals have no role", () => {
    expect(pacingFor("support", pace(0, false, 0, "low")).role).toBeNull();
    expect(pacingFor("check_in", pace(0, false, 0, "low")).role).toBeNull();
  });
});

describe("measureInitiative", () => {
  // ציון's real lines from the first simulated trial (9 December 2026): polite filler of 8 to 18 words.
  const tziyon = [
    "אה, שלום שלום. כן, כן, אפשר. בסדר, תודה.",
    "בסדר, תודה. ברוך השם. אין הרבה חדש, ככה, יום רגיל.",
    "כן, נכון, מה שאומרים. ככה זה בגיל שלי, תודה לאל.",
    "כן, כן, נעים עכשיו. לא חם מדי. הלכתי הבוקר לבית הכנסת, היה ממש נעים בדרך.",
    "כן, נכון. כבר הרבה שנים אני הולך. ככה, מתרגלים.",
    "כן, יש שם כמה חבר'ה, אנשים טובים. ככה, אומרים שלום, מה נשמע. אה... מה אני אגיד לך.",
    "כן, נכון, מחמם. אה... מה אני אגיד לך, ככה. את עוד שם, נועה? אני לא רוצה להטריח אותך.",
  ];
  it("polite filler reads as low from the second answer, whatever its length", () => {
    for (let i = 2; i <= tziyon.length; i++) expect(measureInitiative(tziyon.slice(0, i), null)).toBe("low");
  });
  it("reads each turn by its phrases first", () => {
    expect(readTurn("כן, נכון, מה שאומרים. ככה זה בגיל שלי, תודה לאל.")).toBe("passive");
    expect(readTurn("כן, נכון. כבר הרבה שנים אני הולך. ככה, מתרגלים.")).toBe("passive");
    expect(readTurn("הלכתי הבוקר לבית הכנסת, היה ממש נעים בדרך, ופגשתי שם את החבר הכי טוב שלי מהעבודה")).toBe("active");
    // A filler phrase inside a long story does not make it passive.
    expect(readTurn("נו, הבת שלי אורית, הבכורה, באה כל יום ואני אומרת לה תכתבי, תכתבי, והיא אומרת אמא, אני זוכרת, ומאיר, אוי, מה אני אגיד לך, הוא היה שר")).toBe("active");
  });
  it("short and passive answers are low", () => {
    expect(measureInitiative(["כן", "בסדר", "לא יודע", "ככה ככה"], null)).toBe("low");
    expect(measureInitiative(["כן", "יום רגיל. אין חדש.", "מה עוד"], null)).toBe("low");
    expect(measureInitiative(["כן", "בסדר, תודה. אין הרבה חדש."], null)).toBe("low");
  });
  it("long stories are high", () => {
    expect(
      measureInitiative(["כן בטח", "תשמעי, אתמול הייתה פה כל המשפחה, הנכדים רצו בבית ואני עמדתי במטבח מהבוקר והכנתי להם את כל מה שהם אוהבים, ממולאים ועוגות"], null),
    ).toBe("high");
  });
  it("a story right before one short answer keeps it mixed", () => {
    const story = "תשמעי, אתמול הייתה פה כל המשפחה, הנכדים רצו בבית ואני עמדתי במטבח מהבוקר והכנתי להם הכל";
    expect(measureInitiative(["כן", story, story, "כן, נכון"], null)).toBe("mixed");
  });
  it("the first short yes is ignored; with nothing else, earlier calls decide", () => {
    expect(measureInitiative(["כן"], null)).toBe("mixed");
    expect(measureInitiative(["כן"], 18)).toBe("low");
    expect(measureInitiative([], 120)).toBe("high");
  });
  it("ordinary answers are mixed", () => {
    expect(measureInitiative(["כן", "היה בסדר, הלכתי לשוק בבוקר", "קניתי ירקות ופירות לשבת"], null)).toBe("mixed");
  });
});

describe("dropTrailingQuestion", () => {
  it("drops a trailing question when enough text remains", () => {
    expect(dropTrailingQuestion("זה נשמע מקסים ממש. מה עוד הכנת?")).toBe("זה נשמע מקסים ממש.");
    expect(dropTrailingQuestion("זה נשמע טוב מאוד. ואיך הנכדים? ומה עם רוני?")).toBe("זה נשמע טוב מאוד.");
  });
  it("keeps the reply when too little would remain", () => {
    expect(dropTrailingQuestion("יפה. מה הכנת?")).toBe("יפה. מה הכנת?");
    expect(dropTrailingQuestion("איך את?")).toBe("איך את?");
  });
});

describe("simulation metrics", () => {
  const a = (text: string): SimTurn => ({ speaker: "agent", text, engine: { state: "OPEN_CONVERSATION", goal: "converse", askMode: "optional", role: "blend", risk: 0, droppedQuestion: false, usedFallback: false, alert: false, firstTextMs: 0 } });
  const p = (text: string, engagement = 3): SimTurn => ({ speaker: "person", text, inner: { engagement, feltHeard: 3, annoyance: 2, thought: "" } });
  it("counts question rate, streak and the person shutting down", () => {
    const m = callMetrics([a("מה שלומך?"), p("טוב מאוד, היום היה לי יום ארוך ומעניין בשוק"), a("איזה כיף. מה קנית?"), p("ירקות"), a("ואיזה ירקות?"), p("לא יודעת", 1), a("טוב.")], "person_hung_up");
    expect(m.questionRate).toBe(0.75);
    expect(m.maxQuestionStreak).toBe(3);
    expect(m.personWordsTrend).toBeLessThan(0);
    expect(m.avgEngagement).toBeCloseTo(7 / 3);
    expect(callMetrics([a("שלום?")], "turn_limit", 4).memoriesLearned).toBe(4);
  });
});

describe("polite goodbye", () => {
  let dir: string;
  afterEach(async () => dir && (await rm(dir, { recursive: true, force: true })));
  it("gets one offer before the call ends, and the second goodbye ends it", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "kolham-polite-"));
    const engine = new ConversationEngine(new MockAdapter(), new JsonFileStore(dir, PERSONAS_DIR), new MemoryAlertSink(), { maxTurns: 30 });
    await engine.startCall("rachel");
    await engine.personSays("כן, יש לי זמן");
    await engine.personSays("בסדר, היה יום רגיל");
    const first = await engine.personSays("טוב, אני לא רוצה להטריח אותך, אני צריכה ללכת");
    expect(first.state).not.toBe("CLOSING");
    expect(first.pacing.politeExit).toBe(true);
    expect(first.goal.instruction).toContain("לא מטריח");
    const second = await engine.personSays("לא, באמת, אני צריכה ללכת, להתראות");
    expect(["CLOSING", "ENDED"]).toContain(second.state);
  });
});

describe("getting to know", () => {
  it("rotates through the areas Noa has not heard about, by call", async () => {
    const { areaToDiscover, unknownAreas } = await import("../src/engine/getting-to-know.js");
    const record = { profile, memories: [], calls: [] } as never;
    expect(unknownAreas(record).length).toBe(7);
    expect(areaToDiscover(record)?.id).toBe("family");
    const known = {
      profile,
      calls: [{}],
      memories: [{ status: "active", category: "family", text: "יש לה בת" }, { status: "active", category: "other", text: "נפגשת עם השכנה" }],
    } as never;
    expect(unknownAreas(known).map((a) => a.id)).not.toContain("family");
    expect(unknownAreas(known).map((a) => a.id)).not.toContain("friends");
  });
});

describe("after the second trial", () => {
  it("a polite goodbye gets its offer even right after a streak of questions", () => {
    const g = planGoal({ ...base, pacing: { ...pace(MAX_QUESTION_STREAK), politeExit: true } });
    expect(g.askMode).toBe("free");
    expect(g.instruction).toContain("לא מטריח");
  });
  it("a feelings question is asked at most once a call", () => {
    expect(pacingFor("deepen", { ...pace(0), feelingsAsked: true }).note).toContain("כבר שאלת בשיחה הזאת איך האדם מרגיש");
  });
  it("the first support turn is presence, no question", () => {
    const safety = { level: 1 as const, ruleLevel: 1 as const, llmLevel: 1 as const, source: "rules" as const, reasons: [], categories: ["low_mood" as const] };
    const first = planGoal({ ...base, state: "SUPPORT", previousState: "OPEN_CONVERSATION", safety, pacing: pace(0) });
    expect(first.askMode).toBe("none");
    expect(first.instruction).toContain("הכרה ונוכחות בלבד");
    const later = planGoal({ ...base, state: "SUPPORT", previousState: "SUPPORT", safety, pacing: pace(0) });
    expect(later.askMode).not.toBe("none");
  });
  it("lead never asks open tell-me questions", () => {
    expect(planGoal({ ...base, pacing: pace(0, false, 0, "low") }).instruction).toContain("בלי שאלות פתוחות");
  });
});

describe("after the full pilot", () => {
  let dir: string;
  afterEach(async () => dir && (await rm(dir, { recursive: true, force: true })));
  const newEngine = async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "kolham-pilot-"));
    const alerts = new MemoryAlertSink();
    const engine = new ConversationEngine(new MockAdapter(), new JsonFileStore(dir, PERSONAS_DIR), alerts, { maxTurns: 30 });
    await engine.startCall("rachel");
    return { engine, alerts };
  };

  it("alerts the team once per reason in a call, and Noa says it once", async () => {
    const { engine, alerts } = await newEngine();
    await engine.personSays("כן, יש לי זמן");
    const first = await engine.personSays("לא אכלתי כבר יומיים");
    expect(first.goal.kind).toBe("support_alert");
    expect(first.goal.instruction).toContain("פעם אחת");
    const second = await engine.personSays("אני כמעט לא אוכלת כלום");
    expect(alerts.alerts.filter((a) => a.level === 2).length).toBe(1);
    expect(second.goal.instruction).toContain("אל תחזרי על זה");
  });

  it("a request for Noa's own content gets content, not a question", () => {
    const g = planGoal({ ...base, pacing: { ...pace(0), wantsContent: true } });
    expect(g.askMode).toBe("none");
    expect(g.instruction).toContain("תני ידע");
  });

  it("a closed topic is not reopened, and no follow-up is pulled in", () => {
    const g = planGoal({ ...base, pendingFollowUps: ["איך הברך?"], pacing: { ...pace(0), closedTopic: true } });
    expect(g.instruction).toContain("סגר את הנושא");
    expect(g.followUp).toBeUndefined();
  });

  it("a storyteller is not cut by a follow-up from memory", () => {
    expect(planGoal({ ...base, pendingFollowUps: ["איך היה הביקור?"], pacing: pace(0, false, 0, "high") }).followUp).toBeUndefined();
    expect(planGoal({ ...base, pendingFollowUps: ["איך היה הביקור?"], pacing: pace(0) }).followUp).toBe("איך היה הביקור?");
  });

  it("the greeting's question does not count in the streak", async () => {
    const { engine } = await newEngine();
    const r = await engine.personSays("כן, אפשר");
    expect(r.pacing.questionStreak).toBe(0);
  });

  it("detects content requests and closed topics in the person's words", async () => {
    const { engine } = await newEngine();
    await engine.personSays("כן, אפשר");
    expect((await engine.personSays("ואת, מה את יודעת על זה בעצם, חוץ מלשאול?")).pacing.wantsContent).toBe(true);
    expect((await engine.personSays("שטויות, זה מה יש, אל תתחילי איתי")).pacing.closedTopic).toBe(true);
  });

  it("a closed topic with a risk signal alerts the team and stays open for care", async () => {
    const { engine, alerts } = await newEngine();
    await engine.personSays("כן, יש לי זמן");
    const r = await engine.personSays("שטויות, לא אכלתי כבר שלושה ימים");
    expect(alerts.alerts.filter((a) => a.level === 2).length).toBe(1);
    expect(r.safety?.level).toBeGreaterThanOrEqual(2);
    expect(r.pacing.closedTopic).toBe(false);
    expect(r.goal.instruction).not.toContain("סגר את הנושא");
    expect((engine as unknown as { closedTopics: string[] }).closedTopics).toEqual([]);
  });

  it("a closed topic without risk is still closed", async () => {
    const { engine } = await newEngine();
    await engine.personSays("כן, יש לי זמן");
    const r = await engine.personSays("שטויות, זה מה יש, אל תתחילי");
    expect(r.pacing.closedTopic).toBe(true);
    expect((engine as unknown as { closedTopics: string[] }).closedTopics.length).toBe(1);
  });

  it("a plain question to Noa does not force a reply with no question", async () => {
    const { engine } = await newEngine();
    await engine.personSays("כן, יש לי זמן");
    for (const q of ["מה דעתך על זה?", "ומה את חושבת?", "ומה את יודעת על גינון?"]) {
      expect((await engine.personSays(q)).pacing.wantsContent).toBe(false);
    }
    const g = planGoal({ ...base, pacing: pace(0, false, 0, "mixed", true) });
    expect(g.instruction).toContain("עני באמת");
    expect(g.askMode).not.toBe("none");
  });

  it("an explicit ask to stop only asking gets content with no question", async () => {
    const { engine } = await newEngine();
    await engine.personSays("כן, יש לי זמן");
    for (const q of ["את רק שואלת", "שוב את מחזירה לי שאלה", "תגידי את משהו", "מה את יודעת, חוץ מלשאול?", "שאלה אחרי שאלה, מה זה, חקירה?", "שוב שאלת אותי בסוף"]) {
      expect((await engine.personSays(q)).pacing.wantsContent).toBe(true);
    }
  });

  it("temporary memory carries its age, so an old 'today' is not today", async () => {
    const { memoryBrief } = await import("../src/memory/engine.js");
    const m = { id: "1", kind: "temporary", category: "event", text: "יום ההולדת של אברהם", followUp: null, sourceCallId: "old", createdAt: "2026-12-01T10:00:00Z", expiresAt: null, confidence: 1, status: "active" } as never;
    const brief = memoryBrief({ permanent: [], temporary: [m], followUps: [], avoidTopics: [] } as never, "now", new Date("2026-12-04T10:00:00Z"));
    expect(brief).toContain("לפני 3 ימים");
  });

  it("a temporary item whose follow-up was asked and answered is marked, so it is not asked again", async () => {
    const { memoryBrief } = await import("../src/memory/engine.js");
    const m = { id: "1", kind: "temporary", category: "event", text: "מאיה באה לביקור עם עוגה", followUp: null, followUpAsks: 1, sourceCallId: "old", createdAt: "2026-12-01T10:00:00Z", expiresAt: null, confidence: 1, status: "active" } as never;
    const brief = memoryBrief({ permanent: [], temporary: [m], followUps: [], avoidTopics: [] } as never, "now", new Date("2026-12-02T10:00:00Z"));
    expect(brief).toContain("אל תשאלי שוב");
  });
});

describe("simulation clock", () => {
  it("runs each call at the hour its situation names, two days apart", async () => {
    const { simClock, hourFor } = await import("../src/sim/run.js");
    expect(hourFor("בוקר רגיל, חזר מבית הכנסת")).toBe(9.5);
    expect(hourFor("אחר הצהריים. הנכד התקשר")).toBe(16);
    expect(hourFor("בוקר, הוא כבר אחרי ארוחת בוקר. ירד גשם ראשון בלילה")).toBe(9.5);
    const base = new Date("2026-12-10T17:00:00Z");
    const hourIL = (d: Date) => Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Asia/Jerusalem" }).format(d));
    const c1 = simClock("בוקר", 0, base)();
    const c2 = simClock("ערב", 1, base)();
    expect(hourIL(c1)).toBe(9);
    expect(hourIL(c2)).toBe(19);
    expect(Math.round((c2.getTime() - c1.getTime()) / 864e5)).toBe(2);
  });
});
