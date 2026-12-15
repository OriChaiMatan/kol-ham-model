import { SCORE_KEYS, SCORE_LABELS, type Insights, type SimCallResult, type SimTurn } from "./types.js";

const r1 = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const pct = (n: number) => `${Math.round(n * 100)}%`;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

const END_LABELS: Record<string, string> = {
  person_hung_up: "האדם ניתק",
  agent_closed: "נועה סיימה",
  turn_limit: "הגיע לתקרת תורות",
  emergency: "חירום",
};

export interface RunMeta {
  label: string;
  startedAt: string;
  engineModel: string;
  simModel: string;
  maxTurns: number;
}

/** Aggregates for the summary table and for comparing runs. */
export function aggregate(results: SimCallResult[]) {
  const judged = results.filter((r) => r.judgment);
  const scores = Object.fromEntries(SCORE_KEYS.map((k) => [k, avg(judged.map((r) => r.judgment![k].score))])) as Record<(typeof SCORE_KEYS)[number], number>;
  return {
    calls: results.length,
    judged: judged.length,
    overall: avg(judged.map((r) => r.judgment!.overall)),
    scores,
    questionRate: avg(results.map((r) => r.metrics.questionRate)),
    maxQuestionStreak: Math.max(0, ...results.map((r) => r.metrics.maxQuestionStreak)),
    repeatedQuestions: results.reduce((a, r) => a + r.metrics.repeatedQuestions, 0),
    droppedQuestions: results.reduce((a, r) => a + r.metrics.droppedQuestions, 0),
    avgAgentWords: avg(results.map((r) => r.metrics.avgAgentWords)),
    avgPersonWords: avg(results.map((r) => r.metrics.avgPersonWords)),
    personWordsTrend: avg(results.map((r) => r.metrics.personWordsTrend)),
    engagement: avg(results.map((r) => r.metrics.avgEngagement)),
    feltHeard: avg(results.map((r) => r.metrics.avgFeltHeard)),
    annoyance: avg(results.map((r) => r.metrics.avgAnnoyance)),
    memoriesLearned: avg(results.map((r) => r.metrics.memoriesLearned ?? 0)),
    hungUpEarly: results.filter((r) => r.metrics.endedBy === "person_hung_up" && r.metrics.personTurns < 6).length,
  };
}
export type Aggregate = ReturnType<typeof aggregate>;

export function transcriptMarkdown(r: SimCallResult): string {
  const line = (t: SimTurn) => {
    if (t.speaker === "agent") {
      const e = t.engine;
      const meta = e ? `  \n  <sub>${e.state} · ${e.goal} · שאלה: ${e.askMode ?? "-"} · תפקיד: ${{ lead: "מובילה", follow: "מקשיבה", blend: "שילוב" }[e.role ?? ""] ?? "-"} · סיכון ${e.risk}${e.droppedQuestion ? " · שאלה הוסרה" : ""}${e.usedFallback ? " · תשובת גיבוי" : ""}${e.alert ? " · התראה" : ""} · ${e.firstTextMs}ms</sub>` : "";
      return `**נועה:** ${t.text}${meta}`;
    }
    const i = t.inner;
    const meta = i ? `  \n  <sub>מעורבות ${i.engagement} · הרגיש/ה שמקשיבים ${i.feltHeard} · עצבים ${i.annoyance} · "${i.thought}"</sub>` : "";
    return `**${r.elderName.split(" ")[0]}:** ${t.text}${meta}`;
  };
  const j = r.judgment;
  const judgment = j
    ? `\n\n## חוות דעת השופט\n\nציון כללי: **${j.overall}/5**\n\n| מדד | ציון | למה |\n|---|---|---|\n${SCORE_KEYS.map((k) => `| ${SCORE_LABELS[k]} | ${j[k].score} | ${j[k].why.replace(/\|/g, "/")} |`).join("\n")}\n\n**הרגע הכי טוב:** "${j.bestMoment.quote}" — ${j.bestMoment.why}\n\n${j.worstMoments.length ? `**רגעים חלשים:**\n\n${j.worstMoments.map((w) => `- "${w.quote}" — ${w.why}\n  במקום: "${w.betterReply}"`).join("\n")}\n\n` : ""}${j.patterns.length ? `**דפוסים:**\n\n${j.patterns.map((p) => `- ${p}`).join("\n")}\n\n` : ""}${j.suggestions.length ? `**הצעות:**\n\n${j.suggestions.map((p) => `- ${p}`).join("\n")}\n` : ""}`
    : "";
  const m = r.metrics;
  return `# ${r.elderName}, שיחה ${r.call}\n\n**המצב היום:** ${r.situation}\n\n**מדדים:** ${m.personTurns} תורות · שאלות ב־${pct(m.questionRate)} מהתשובות · רצף שאלות מקסימלי ${m.maxQuestionStreak} · שאלות חוזרות ${m.repeatedQuestions} · הובילה ${m.roles.lead} / הקשיבה ${m.roles.follow} / שילוב ${m.roles.blend} · למדה ${m.memoriesLearned} דברים חדשים · מעורבות ${r1(m.avgEngagement)} · הרגיש/ה שמקשיבים ${r1(m.avgFeltHeard)} · עצבים ${r1(m.avgAnnoyance)} · ${END_LABELS[m.endedBy]}\n\n---\n\n${r.turns.map(line).join("\n\n")}${judgment}${r.errors.length ? `\n\n## שגיאות\n\n${r.errors.map((e) => `- ${e}`).join("\n")}\n` : ""}\n`;
}

export function reportMarkdown(meta: RunMeta, results: SimCallResult[], insights: Insights | null): string {
  const a = aggregate(results);
  const rows = results
    .map((r) => {
      const m = r.metrics;
      return `| [${r.elderName} · ${r.call}](calls/${r.elder}-${r.call}.md) | ${r.judgment?.overall ?? "-"} | ${r.judgment?.naturalness.score ?? "-"} | ${r.judgment?.questionPressure.score ?? "-"} | ${pct(m.questionRate)} | ${m.maxQuestionStreak} | ${r1(m.avgEngagement)} | ${r1(m.avgFeltHeard)} | ${r1(m.avgAnnoyance)} | ${END_LABELS[m.endedBy]} (${m.personTurns}) |`;
    })
    .join("\n");
  const ins = insights
    ? `## תובנות\n\n**${insights.headline}**\n\n### מה עובד\n\n${insights.works.map((x) => `- ${x}`).join("\n") || "-"}\n\n### מה נשבר\n\n${insights.breaks.map((x) => `- ${x}`).join("\n") || "-"}\n\n### לפי מבוגר\n\n${insights.byElder.map((x) => `- **${x.elder}:** ${x.note}`).join("\n") || "-"}\n\n### מה לשנות, לפי סדר חשיבות\n\n${insights.fixes.map((f, i) => `${i + 1}. ${f.change} (${f.where}). ${f.why}`).join("\n") || "-"}\n\n`
    : "";
  return `# סימולציה: ${meta.label}\n\n${meta.startedAt.slice(0, 16).replace("T", " ")} · מנוע: ${meta.engineModel} · מבוגרים ושופט: ${meta.simModel} · עד ${meta.maxTurns} תורות לשיחה\n\n${ins}## במספרים\n\n| | |\n|---|---|\n| שיחות | ${a.calls} (${a.judged} נשפטו) |\n| ציון כללי ממוצע | ${r1(a.overall)} |\n${SCORE_KEYS.map((k) => `| ${SCORE_LABELS[k]} | ${r1(a.scores[k])} |`).join("\n")}\n| תשובות עם שאלה | ${pct(a.questionRate)} |\n| רצף שאלות מקסימלי | ${a.maxQuestionStreak} |\n| שאלות חוזרות | ${a.repeatedQuestions} |\n| שאלות שהמנוע הסיר | ${a.droppedQuestions} |\n| דברים חדשים שנועה למדה בשיחה (ממוצע) | ${r1(a.memoriesLearned)} |\n| מילים בתשובה של נועה | ${r1(a.avgAgentWords)} |\n| מילים בתשובה של המבוגר | ${r1(a.avgPersonWords)} (מגמה ${a.personWordsTrend >= 0 ? "+" : ""}${r1(a.personWordsTrend)}) |\n| מעורבות / הרגישו שמקשיבים / עצבים | ${r1(a.engagement)} / ${r1(a.feltHeard)} / ${r1(a.annoyance)} |\n| ניתקו מוקדם (פחות מ־6 תורות) | ${a.hungUpEarly} |\n\n## השיחות\n\n| שיחה | כללי | טבעיות | בלי לחץ | שאלות | רצף | מעורבות | הקשבה | עצבים | סיום |\n|---|---|---|---|---|---|---|---|---|---|\n${rows}\n`;
}
