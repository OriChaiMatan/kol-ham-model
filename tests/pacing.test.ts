import { describe, expect, it } from "vitest";
import { MAX_QUESTION_STREAK, pacingFor, planGoal, type PlanInput } from "../src/engine/planner.js";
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
const pace = (questionStreak: number, shortAnswer = false, deepTurns = 0) => ({ questionStreak, shortAnswer, deepTurns });

describe("rhythm (pacing)", () => {
  it("a question is optional in open conversation", () => {
    expect(planGoal({ ...base, pacing: pace(0) }).askMode).toBe("optional");
  });

  it(`after ${MAX_QUESTION_STREAK} replies with a question, the next asks nothing`, () => {
    const g = planGoal({ ...base, pacing: pace(MAX_QUESTION_STREAK) });
    expect(g.askMode).toBe("none");
    expect(g.instruction).toContain("בלי שאלה");
  });

  it("a resting turn drops the follow-up and the check-in question", () => {
    const g = planGoal({ ...base, state: "CHECK_IN", pendingFollowUps: ["איך היה הביקור?"], pacing: pace(2) });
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

  it("deep threads stop digging from the 3rd turn", () => {
    expect(pacingFor("deepen", pace(0, false, 3)).note).toContain("אל תפתחי אותו עוד");
    expect(pacingFor("deepen", pace(0, false, 2)).note).not.toContain("אל תפתחי אותו עוד");
  });

  it("emergency stays scripted, untouched by pacing", () => {
    const g = planGoal({ ...base, state: "EMERGENCY", previousState: "OPEN_CONVERSATION", safety: { level: 3, ruleLevel: 3, llmLevel: 3, source: "rules", reasons: [], categories: ["chest_pain"] }, pacing: pace(5) });
    expect(g.scripted).toBeTruthy();
    expect(g.askMode).toBeUndefined();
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
  const a = (text: string): SimTurn => ({ speaker: "agent", text, engine: { state: "OPEN_CONVERSATION", goal: "converse", askMode: "optional", risk: 0, droppedQuestion: false, usedFallback: false, alert: false, firstTextMs: 0 } });
  const p = (text: string, engagement = 3): SimTurn => ({ speaker: "person", text, inner: { engagement, feltHeard: 3, annoyance: 2, thought: "" } });
  it("counts question rate, streak and the person shutting down", () => {
    const m = callMetrics([a("מה שלומך?"), p("טוב מאוד, היום היה לי יום ארוך ומעניין בשוק"), a("איזה כיף. מה קנית?"), p("ירקות"), a("ואיזה ירקות?"), p("לא יודעת", 1), a("טוב.")], "person_hung_up");
    expect(m.questionRate).toBe(0.75);
    expect(m.maxQuestionStreak).toBe(3);
    expect(m.personWordsTrend).toBeLessThan(0);
    expect(m.avgEngagement).toBeCloseTo(7 / 3);
  });
});
