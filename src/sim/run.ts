import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { LLMAdapter } from "../llm/adapter.js";
import { ConversationEngine, type TurnResult } from "../engine/conversation.js";
import { memoryBrief, relevantMemory } from "../memory/engine.js";
import { JsonFileStore } from "../memory/store.js";
import { MemoryAlertSink } from "../safety/engine.js";
import { callMetrics } from "./metrics.js";
import { characterCard, elderPrompt, judgePrompt, renderTranscript } from "./prompts.js";
import type { SimLLM } from "./llm.js";
import type { CallMetrics, Elder, SimCallResult, SimTurn } from "./types.js";

export interface RunOptions {
  /** Max person turns per call. */
  maxTurns: number;
  /** How many of the elder's calls to run (in order). */
  calls: number;
  judge: boolean;
  /** Called after every turn, for live progress. */
  onTurn?: (elderId: string, call: number, turn: SimTurn) => void;
}

function agentTurn(r: TurnResult): SimTurn {
  return {
    speaker: "agent",
    text: r.reply,
    engine: {
      state: r.state,
      goal: r.goal.kind,
      askMode: r.goal.askMode ?? null,
      role: r.goal.role ?? null,
      risk: r.safety?.level ?? 0,
      droppedQuestion: r.droppedQuestion,
      usedFallback: r.usedFallback,
      alert: r.alert !== null,
      firstTextMs: r.latencyMs.firstText,
    },
  };
}

/**
 * Runs all calls of one elder against the real engine, in a fresh temp store,
 * so memory carries from call to call exactly as it would in production.
 */
export async function runElder(elder: Elder, engineLLM: LLMAdapter, sim: SimLLM, opts: RunOptions): Promise<SimCallResult[]> {
  const tmp = await mkdtemp(path.join(os.tmpdir(), "kolham-sim-"));
  const personasDir = path.join(tmp, "personas");
  await mkdir(personasDir, { recursive: true });
  await writeFile(
    path.join(personasDir, `${elder.profile.id}.json`),
    JSON.stringify({ _note: "SYNTHETIC sim elder", profile: elder.profile, memories: elder.memories, calls: [] }),
  );
  const store = new JsonFileStore(path.join(tmp, "data"), personasDir);
  const card = characterCard(elder);
  const results: SimCallResult[] = [];
  const previousCalls: string[] = [];

  try {
    for (const [ci, call] of elder.calls.slice(0, opts.calls).entries()) {
      const alerts = new MemoryAlertSink();
      // A turn cap above the sim's, so the engine's own closing logic is what we test.
      const engine = new ConversationEngine(engineLLM, store, alerts, { maxTurns: opts.maxTurns + 4 });
      const errors: string[] = [];
      const turns: SimTurn[] = [];
      const push = (t: SimTurn) => {
        turns.push(t);
        opts.onTurn?.(elder.profile.id, ci + 1, t);
      };

      const opening = await engine.startCall(elder.profile.id);
      const memoryBefore = memoryBrief(relevantMemory(engine.person, new Date()), engine.currentCallId);
      push(agentTurn(opening));
      let endedBy: CallMetrics["endedBy"] = "turn_limit";
      let personTurn = 0;
      let memoriesLearned = 0;

      while (!engine.isEnded && personTurn < opts.maxTurns) {
        let said;
        try {
          said = await sim.elderSay(
            elderPrompt({ card, situation: call.situation, bringUp: call.bringUp, previousCalls, transcript: turns, callNumber: ci + 1, turnsLeft: opts.maxTurns - personTurn }),
            { verbosity: elder.character.speech.verbosity, phrases: elder.character.speech.phrases, personTurn, maxTurns: opts.maxTurns },
          );
        } catch (err) {
          errors.push(`elder: ${(err as Error).message}`);
          break;
        }
        personTurn++;
        const { say, hangUp, ...inner } = said;
        push({ speaker: "person", text: say, inner });

        const r = await engine.personSays(say);
        memoriesLearned += (await r.background).memoryAdded.length;
        errors.push(...r.errors);
        push(agentTurn(r));

        if (r.goal.kind === "emergency" && engine.isEnded) endedBy = "emergency";
        else if (engine.isEnded) endedBy = hangUp ? "person_hung_up" : "agent_closed";
        else if (hangUp) {
          endedBy = "person_hung_up";
          break;
        }
      }
      await engine.endCall("manual");

      const metrics = callMetrics(turns, endedBy, memoriesLearned);
      let judgment = null;
      if (opts.judge) {
        try {
          judgment = await sim.judge(
            judgePrompt({ card, tests: elder.tests, situation: call.situation, callNumber: ci + 1, turns, memoryBefore }),
            metrics,
          );
        } catch (err) {
          errors.push(`judge: ${(err as Error).message}`);
        }
      }
      previousCalls.push(renderTranscript(turns, { agent: "נועה", person: "אני" }));
      results.push({ elder: elder.profile.id, elderName: elder.profile.name, call: ci + 1, situation: call.situation, turns, metrics, judgment, errors });
    }
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
  return results;
}
