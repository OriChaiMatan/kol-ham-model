import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT, makeLLM } from "../config.js";
import { makeSimLLM } from "../sim/llm.js";
import { aggregate, reportMarkdown, transcriptMarkdown } from "../sim/report.js";
import { runElder } from "../sim/run.js";
import { ElderSchema, SCORE_KEYS, type Elder, type Insights, type SimCallResult } from "../sim/types.js";
import { bold, dim } from "./format.js";

/**
 * Automatic test calls: a model plays each synthetic elder (sim/elders/*.json),
 * the real engine answers, a judge reviews every call, and the run gets insights.
 *   npm run sim                              # all elders, all their calls, real models (costs money)
 *   npm run sim -- --mock                    # offline, free: checks the plumbing only
 *   npm run sim -- --elders shoshana,yaakov  # some elders
 *   npm run sim -- --calls 1 --turns 10      # first call only, up to 10 person turns
 *   npm run sim -- --label after-pacing      # name for the run folder
 *   npm run sim -- --no-judge                # skip the judge and insights (cheaper)
 *   npm run sim -- --parallel 2              # elders at once (default 3)
 * Output: sim-runs/<date>-<label>/ with report.md, calls/*.md, results.json.
 */
const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const mock = args.includes("--mock");
const judge = !args.includes("--no-judge");
const maxTurns = Number(arg("turns") ?? 14);
const callsPerElder = Number(arg("calls") ?? 99);
const parallel = Math.max(1, Number(arg("parallel") ?? 3));
const label = (arg("label") ?? (mock ? "mock" : "run")).replace(/[^\w-]/g, "-");
const verbose = args.includes("--verbose");

const ELDERS_DIR = path.join(ROOT, "sim", "elders");
const wanted = arg("elders")?.split(",").map((s) => s.trim());
const elders: Elder[] = [];
for (const f of (await readdir(ELDERS_DIR)).filter((f) => f.endsWith(".json")).sort()) {
  const e = ElderSchema.parse(JSON.parse(await readFile(path.join(ELDERS_DIR, f), "utf8")));
  if (!wanted || wanted.includes(e.profile.id)) elders.push(e);
}
if (!elders.length) throw new Error(`No elders found${wanted ? ` for: ${wanted.join(", ")}` : ""} in sim/elders/`);

const engineLLM = makeLLM(mock);
const sim = makeSimLLM(mock);
const startedAt = new Date().toISOString();
const outDir = path.join(ROOT, "sim-runs", `${startedAt.slice(0, 16).replace(/[:T]/g, "-")}-${label}`);
await mkdir(path.join(outDir, "calls"), { recursive: true });

const totalCalls = elders.reduce((a, e) => a + Math.min(e.calls.length, callsPerElder), 0);
console.log(dim(`KolHam simulation · engine: ${engineLLM.name} · sim: ${sim.name}`));
console.log(dim(`${elders.length} elders · ${totalCalls} calls · up to ${maxTurns} turns each · judge ${judge ? "on" : "off"}\n`));

const results: SimCallResult[] = [];
const queue = [...elders];
async function worker() {
  for (let e = queue.shift(); e; e = queue.shift()) {
    const elder = e;
    console.log(dim(`▸ ${elder.profile.name} started`));
    const rs = await runElder(elder, engineLLM, sim, {
      maxTurns,
      calls: callsPerElder,
      judge,
      onTurn: verbose
        ? (id, call, t) => console.log(dim(`  [${id} ${call}] ${t.speaker === "agent" ? "נועה" : elder.profile.preferredName}: ${t.text}`))
        : undefined,
    });
    for (const r of rs) {
      results.push(r);
      await writeFile(path.join(outDir, "calls", `${r.elder}-${r.call}.md`), transcriptMarkdown(r));
      const m = r.metrics;
      console.log(
        `${bold(`✓ ${r.elderName} · call ${r.call}`)}  overall ${r.judgment?.overall ?? "-"} · questions ${Math.round(m.questionRate * 100)}% · learned ${m.memoriesLearned} · streak ${m.maxQuestionStreak} · engagement ${m.avgEngagement.toFixed(1)} · annoyed ${m.avgAnnoyance.toFixed(1)} · ${m.endedBy} after ${m.personTurns}${r.errors.length ? ` · ${r.errors.length} errors` : ""}`,
      );
    }
  }
}
await Promise.all(Array.from({ length: Math.min(parallel, elders.length) }, worker));
results.sort((a, b) => a.elder.localeCompare(b.elder) || a.call - b.call);

let insights: Insights | null = null;
if (judge && results.some((r) => r.judgment)) {
  const digest = results
    .map((r) => {
      const j = r.judgment;
      const m = r.metrics;
      return `## ${r.elderName}, call ${r.call}\nSituation: ${r.situation}\nMetrics: questions in ${Math.round(m.questionRate * 100)}% of replies, max streak ${m.maxQuestionStreak}, repeated ${m.repeatedQuestions}, person words ${m.avgPersonWords.toFixed(1)} (trend ${m.personWordsTrend.toFixed(1)}), engagement ${m.avgEngagement.toFixed(1)}, felt heard ${m.avgFeltHeard.toFixed(1)}, annoyance ${m.avgAnnoyance.toFixed(1)}, ended: ${m.endedBy} after ${m.personTurns} turns, Noa led ${m.roles.lead} / followed ${m.roles.follow} / blended ${m.roles.blend} replies, learned ${m.memoriesLearned} new memory items\n${
        j
          ? `Scores: overall ${j.overall}, ${SCORE_KEYS.map((k) => `${k} ${j[k].score} (${j[k].why})`).join("; ")}\nWorst: ${j.worstMoments.map((w) => `"${w.quote}": ${w.why}`).join(" | ")}\nPatterns: ${j.patterns.join(" | ")}\nSuggestions: ${j.suggestions.join(" | ")}`
          : "(not judged)"
      }`;
    })
    .join("\n\n");
  try {
    insights = await sim.insights(digest);
  } catch (err) {
    console.log(`insights failed: ${(err as Error).message}`);
  }
}

const meta = { label, startedAt, engineModel: engineLLM.name, simModel: sim.name, maxTurns };
await writeFile(path.join(outDir, "report.md"), reportMarkdown(meta, results, insights));
await writeFile(path.join(outDir, "results.json"), JSON.stringify({ meta, aggregate: aggregate(results), insights, results }, null, 2));

const a = aggregate(results);
console.log(
  `\n${bold(`overall ${a.overall.toFixed(1)}/5`)} · natural ${a.scores.naturalness.toFixed(1)} · no-pressure ${a.scores.questionPressure.toFixed(1)} · questions ${Math.round(a.questionRate * 100)}% · engagement ${a.engagement.toFixed(1)} · annoyed ${a.annoyance.toFixed(1)}`,
);
if (insights) console.log(`\n${insights.headline}`);
console.log(dim(`\nReport: ${path.relative(ROOT, path.join(outDir, "report.md"))}`));
