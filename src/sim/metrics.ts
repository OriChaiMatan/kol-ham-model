import { REPEAT_THRESHOLD, extractQuestions, similarity, wordCount } from "../engine/style.js";
import type { CallMetrics, SimTurn } from "./types.js";

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** Hard numbers for one simulated call. No model involved. */
export function callMetrics(turns: SimTurn[], endedBy: CallMetrics["endedBy"], memoriesLearned = 0): CallMetrics {
  const agent = turns.filter((t) => t.speaker === "agent");
  const person = turns.filter((t) => t.speaker === "person");
  // Scripted emergency lines and the final goodbye are not the model's rhythm.
  const generated = agent.filter((t) => t.engine && t.engine.goal !== "emergency");

  let streak = 0;
  let maxStreak = 0;
  for (const t of generated) {
    streak = t.text.includes("?") ? streak + 1 : 0;
    maxStreak = Math.max(maxStreak, streak);
  }

  const asked: string[] = [];
  let repeated = 0;
  for (const t of generated) {
    for (const q of extractQuestions(t.text)) {
      if (asked.some((p) => similarity(p, q) >= REPEAT_THRESHOLD)) repeated++;
      asked.push(q);
    }
  }

  const personWords = person.map((t) => wordCount(t.text));
  const half = Math.floor(personWords.length / 2);
  const inner = person.map((t) => t.inner).filter((i) => !!i);

  return {
    personTurns: person.length,
    agentTurns: agent.length,
    questionRate: generated.length ? generated.filter((t) => t.text.includes("?")).length / generated.length : 0,
    maxQuestionStreak: maxStreak,
    repeatedQuestions: repeated,
    droppedQuestions: agent.filter((t) => t.engine?.droppedQuestion).length,
    fallbacks: agent.filter((t) => t.engine?.usedFallback).length,
    avgAgentWords: avg(generated.map((t) => wordCount(t.text))),
    avgPersonWords: avg(personWords),
    personWordsTrend: half ? avg(personWords.slice(half)) - avg(personWords.slice(0, half)) : 0,
    avgEngagement: avg(inner.map((i) => i.engagement)),
    avgFeltHeard: avg(inner.map((i) => i.feltHeard)),
    avgAnnoyance: avg(inner.map((i) => i.annoyance)),
    maxRisk: Math.max(0, ...agent.map((t) => t.engine?.risk ?? 0)),
    alerts: agent.filter((t) => t.engine?.alert).length,
    endedBy,
    memoriesLearned,
    roles: {
      lead: generated.filter((t) => t.engine?.role === "lead").length,
      follow: generated.filter((t) => t.engine?.role === "follow").length,
      blend: generated.filter((t) => t.engine?.role === "blend").length,
    },
    statesVisited: Array.from(new Set(agent.map((t) => t.engine?.state).filter((s): s is string => !!s))),
  };
}
