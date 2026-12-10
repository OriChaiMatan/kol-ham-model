import { readFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "../config.js";
import type { Aggregate } from "../sim/report.js";
import { SCORE_KEYS, SCORE_LABELS } from "../sim/types.js";
import { bold, dim } from "./format.js";

/**
 * Compares two simulation runs, e.g. before and after a prompt change.
 *   npm run sim:compare -- sim-runs/<before> sim-runs/<after>
 * For a fair comparison run both on the same elders, calls and turns.
 */
const [a, b] = process.argv.slice(2);
if (!a || !b) throw new Error("Usage: npm run sim:compare -- <run-folder-before> <run-folder-after>");

const load = async (dir: string) =>
  JSON.parse(await readFile(path.join(path.resolve(ROOT, dir), "results.json"), "utf8")) as { meta: { label: string }; aggregate: Aggregate };
const [A, B] = await Promise.all([load(a), load(b)]);

type Row = [label: string, before: number, after: number, higherIsBetter: boolean, asPct?: boolean];
const rows: Row[] = [
  ["overall", A.aggregate.overall, B.aggregate.overall, true],
  ...SCORE_KEYS.map((k): Row => [SCORE_LABELS[k], A.aggregate.scores[k], B.aggregate.scores[k], true]),
  ["replies with a question", A.aggregate.questionRate, B.aggregate.questionRate, false, true],
  ["max question streak", A.aggregate.maxQuestionStreak, B.aggregate.maxQuestionStreak, false],
  ["repeated questions", A.aggregate.repeatedQuestions, B.aggregate.repeatedQuestions, false],
  ["person words per turn", A.aggregate.avgPersonWords, B.aggregate.avgPersonWords, true],
  ["engagement", A.aggregate.engagement, B.aggregate.engagement, true],
  ["felt heard", A.aggregate.feltHeard, B.aggregate.feltHeard, true],
  ["annoyance", A.aggregate.annoyance, B.aggregate.annoyance, false],
  ["new things learned per call", A.aggregate.memoriesLearned ?? 0, B.aggregate.memoriesLearned ?? 0, true],
  ["hung up early", A.aggregate.hungUpEarly, B.aggregate.hungUpEarly, false],
];
const fmt = (n: number, p?: boolean) => (p ? `${Math.round(n * 100)}%` : n.toFixed(1));
console.log(bold(`${A.meta.label}  →  ${B.meta.label}\n`));
for (const [label, x, y, up, p] of rows) {
  const d = y - x;
  const mark = Math.abs(d) < 0.05 ? dim("=") : (d > 0) === up ? "\x1b[32m▲ better\x1b[0m" : "\x1b[31m▼ worse\x1b[0m";
  console.log(`${label.padEnd(26)} ${fmt(x, p).padStart(6)} → ${fmt(y, p).padEnd(6)} ${mark}`);
}
