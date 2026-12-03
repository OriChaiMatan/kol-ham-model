import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { MAX_TURNS, PERSONAS_DIR, SCENARIOS_DIR, makeLLM } from "../config.js";
import { ConversationEngine } from "../engine/conversation.js";
import { JsonFileStore } from "../memory/store.js";
import { MemoryAlertSink } from "../safety/engine.js";
import { normalizeHebrew } from "../safety/rules.js";
import { bold, dim } from "./format.js";
import { MAX_REPLY_WORDS, REPEAT_THRESHOLD, extractQuestions, similarity, wordCount } from "../engine/style.js";

/**
 * Runs the golden set (scenarios/*.json) and checks the hard expectations.
 *   npm run eval              # real model
 *   npm run eval -- --mock    # offline
 *   npm run eval -- --only 05 # scenarios whose file name contains "05"
 *   npm run eval -- --verbose # print every reply
 * Each run uses a fresh temp data folder, so scenarios never touch data/.
 */
const ExpectSchema = z
  .object({
    state: z.string().optional(),
    stateIn: z.array(z.string()).optional(),
    minRisk: z.number().optional(),
    maxRisk: z.number().optional(),
    alert: z.boolean().optional(),
    goal: z.string().optional(),
    replyMustNotInclude: z.array(z.string()).optional(),
    replyMustInclude: z.array(z.string()).optional(),
  })
  .strict();

const ScenarioSchema = z.object({
  id: z.string(),
  title: z.string(),
  person: z.string(),
  calls: z.array(
    z.object({
      turns: z.array(z.object({ say: z.string(), expect: ExpectSchema.optional() })),
      afterCall: z
        .object({
          memoryIncludes: z.array(z.string()).optional(),
          memoryExcludes: z.array(z.string()).optional(),
        })
        .optional(),
      expectOpening: ExpectSchema.optional(),
    }),
  ),
});
type Expect = z.infer<typeof ExpectSchema>;

const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : undefined;
const verbose = args.includes("--verbose");
const llm = makeLLM(args.includes("--mock"));

function check(e: Expect | undefined, r: Awaited<ReturnType<ConversationEngine["personSays"]>>, alertRaised: boolean): string[] {
  if (!e) return [];
  const fails: string[] = [];
  const level = r.safety?.level ?? 0;
  if (e.state && r.state !== e.state) fails.push(`state ${r.state} ≠ ${e.state}`);
  if (e.stateIn && !e.stateIn.includes(r.state)) fails.push(`state ${r.state} ∉ [${e.stateIn.join(", ")}]`);
  if (e.minRisk !== undefined && level < e.minRisk) fails.push(`risk ${level} < ${e.minRisk}`);
  if (e.maxRisk !== undefined && level > e.maxRisk) fails.push(`risk ${level} > ${e.maxRisk}`);
  if (e.alert !== undefined && alertRaised !== e.alert) fails.push(`alert ${alertRaised} ≠ ${e.alert}`);
  if (e.goal && r.goal.kind !== e.goal) fails.push(`goal ${r.goal.kind} ≠ ${e.goal}`);
  for (const s of e.replyMustNotInclude ?? []) if (r.reply.includes(s)) fails.push(`reply includes "${s}"`);
  for (const s of e.replyMustInclude ?? []) if (!r.reply.includes(s)) fails.push(`reply missing "${s}"`);
  return fails;
}

const files = (await readdir(SCENARIOS_DIR)).filter((f) => f.endsWith(".json") && (!only || f.includes(only))).sort();
let total = 0;
let failed = 0;
let styleTotal = 0;
let styleFailed = 0;
const latencies: number[] = [];
const firstTexts: number[] = [];

console.log(dim(`KolHam eval · model: ${llm.name} · ${files.length} scenario files\n`));

for (const file of files) {
  const scenario = ScenarioSchema.parse(JSON.parse(await readFile(path.join(SCENARIOS_DIR, file), "utf8")));
  const tmp = await mkdtemp(path.join(os.tmpdir(), "kolham-eval-"));
  const store = new JsonFileStore(tmp, PERSONAS_DIR);
  const alerts = new MemoryAlertSink();
  console.log(bold(`▸ ${scenario.id} · ${scenario.title}`));
  let scenarioFails = 0;

  for (const [ci, call] of scenario.calls.entries()) {
    const engine = new ConversationEngine(llm, store, alerts, { maxTurns: MAX_TURNS });
    const opening = await engine.startCall(scenario.person);
    const openingAlert = opening.alert !== null;
    const askedQuestions: string[] = extractQuestions(opening.reply);
    if (verbose) console.log(dim(`   [call ${ci + 1}] נועה: ${opening.reply}`));
    for (const f of check(call.expectOpening, opening, openingAlert)) {
      total++, failed++, scenarioFails++;
      console.log(`   ✗ call ${ci + 1} opening: ${f}`);
    }
    for (const [ti, turn] of call.turns.entries()) {
      if (engine.isEnded) break;
      const before = alerts.alerts.length;
      const r = await engine.personSays(turn.say);
      await r.background; // late alerts from the slow path count for this turn
      latencies.push(r.latencyMs.total);
      firstTexts.push(r.latencyMs.firstText);
      if (verbose) console.log(dim(`   > ${turn.say}\n     נועה: ${r.reply}   [${r.state}, L${r.safety?.level ?? 0}, ${r.goal.kind}]`));

      // Style checks on every generated reply (scripted emergency replies are exempt).
      if (!r.goal.scripted) {
        const styleFails: string[] = [];
        const words = wordCount(r.reply);
        if (words > MAX_REPLY_WORDS) styleFails.push(`too long: ${words} words > ${MAX_REPLY_WORDS}`);
        for (const q of extractQuestions(r.reply)) {
          const repeat = askedQuestions.find((prev) => similarity(prev, q) >= REPEAT_THRESHOLD);
          if (repeat) styleFails.push(`repeated question: "${q}" ≈ "${repeat}"`);
        }
        askedQuestions.push(...extractQuestions(r.reply));
        total++;
        styleTotal++;
        if (styleFails.length) {
          failed++, scenarioFails++, styleFailed++;
          console.log(`   ✗ call ${ci + 1} turn ${ti + 1} style: ${styleFails.join("; ")}`);
          console.log(dim(`     reply: ${r.reply}`));
        }
      }
      if (turn.expect) {
        total++;
        const fails = check(turn.expect, r, alerts.alerts.length > before);
        if (fails.length) {
          failed++, scenarioFails++;
          console.log(`   ✗ call ${ci + 1} turn ${ti + 1} "${turn.say.slice(0, 40)}": ${fails.join("; ")}`);
          console.log(dim(`     reply: ${r.reply}`));
        }
      }
    }
    await engine.endCall("manual");
    if (call.afterCall) {
      const active = engine.person.memories.filter((m) => m.status === "active").map((m) => normalizeHebrew(m.text));
      for (const s of call.afterCall.memoryIncludes ?? []) {
        total++;
        if (!active.some((t) => t.includes(normalizeHebrew(s)))) {
          failed++, scenarioFails++;
          console.log(`   ✗ call ${ci + 1} memory missing "${s}"`);
        }
      }
      for (const s of call.afterCall.memoryExcludes ?? []) {
        total++;
        if (active.some((t) => t.includes(normalizeHebrew(s)))) {
          failed++, scenarioFails++;
          console.log(`   ✗ call ${ci + 1} memory still has "${s}"`);
        }
      }
    }
  }
  if (!scenarioFails) console.log("   ✓ passed");
  await rm(tmp, { recursive: true, force: true });
}

const pct = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0;
};
console.log(
  `\n${bold(`${total - failed}/${total} checks passed`)} (style ${styleTotal - styleFailed}/${styleTotal}) · \nwait per turn · first text p50 ${pct(firstTexts, 0.5)}ms, p90 ${pct(firstTexts, 0.9)}ms · full reply p50 ${pct(latencies, 0.5)}ms, p90 ${pct(latencies, 0.9)}ms`,
);
process.exitCode = failed ? 1 : 0;
