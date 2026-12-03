import { randomUUID } from "node:crypto";
import { createActor, type Actor } from "xstate";
import type { Alert, Analysis, MemoryItem, PersonRecord, RiskLevel, Route, SafetyDecision, Turn } from "../types.js";
import { moodScore, riskFromLabel } from "../types.js";
import type { LLMAdapter } from "../llm/adapter.js";
import type { MemoryStore } from "../memory/store.js";
import { applyCandidates, forget, memoryBrief, relevantMemory } from "../memory/engine.js";
import { computeTrend, type Trend } from "../memory/trends.js";
import type { AlertSink } from "../safety/engine.js";
import { decideRisk } from "../safety/engine.js";
import { buildSystemPrompt } from "../prompts/identity.js";
import { conversationMachine, type ConvState } from "./machine.js";
import { planGoal, type Goal } from "./planner.js";
import { fallbackReply, validateReply, type Validation } from "./validator.js";
import { extractQuestions } from "./style.js";

export interface EngineConfig {
  maxTurns: number;
}

/** What the background (slow path) produced for a turn, after the reply was already given. */
export interface BackgroundResult {
  analysis: Analysis | null;
  memoryAdded: MemoryItem[];
  /** Set when the full analysis saw more risk than the fast route did. */
  lateAlert: Alert | null;
  ms: number;
  error: string | null;
}

export interface TurnResult {
  reply: string;
  state: ConvState;
  previousState: ConvState;
  goal: Goal;
  route: Route | null;
  safety: SafetyDecision | null;
  memoryDeleted: MemoryItem[];
  alert: Alert | null;
  validation: Validation;
  usedFallback: boolean;
  errors: string[];
  latencyMs: {
    /** Fast-path routing call (intent, risk). */
    route: number;
    /** From the start of the turn until the first reply text arrived (what a caller waits for). */
    firstText: number;
    /** The reply call itself. */
    reply: number;
    /** From the person's words to the full, validated reply. */
    total: number;
  };
  /** Memory extraction and the second risk check, running after the reply. */
  background: Promise<BackgroundResult>;
}

const NO_BACKGROUND: Promise<BackgroundResult> = Promise.resolve({
  analysis: null,
  memoryAdded: [],
  lateAlert: null,
  ms: 0,
  error: null,
});

/**
 * Orchestrates one call. Every person turn runs the 7 steps from
 * docs/phase-0/02-conversation-map.md, split in two paths:
 *
 *   fast path (the person waits):  route → safety rules → state → goal → reply → validate
 *   slow path (after the reply):   full analysis → memory → second risk check
 *
 * Safety never waits for the slow path: deterministic rules and the route's risk
 * decide before the reply. If the slow path finds more risk, it raises the alert
 * at once and carries the level into the next turn.
 */
export class ConversationEngine {
  private record!: PersonRecord;
  private actor!: Actor<typeof conversationMachine>;
  private callId = "";
  private startedAt = new Date();
  private transcript: Turn[] = [];
  private routes: Route[] = [];
  private analyses: Analysis[] = [];
  private maxRisk: RiskLevel = 0;
  private trend!: Trend;
  private askedFollowUps = new Set<string>();
  private systemPrompt = "";
  private ended = false;
  /** memory id → index of the person turn it came from, for redaction on "forget". */
  private memoryTurnIndex = new Map<string, number>();
  private forgotThisCall = false;
  /** Risk found late by the slow path, applied on the next turn. */
  private carriedRisk: RiskLevel = 0;
  private pending: Promise<BackgroundResult> = NO_BACKGROUND;

  constructor(
    private readonly llm: LLMAdapter,
    private readonly store: MemoryStore,
    private readonly alerts: AlertSink,
    private readonly config: EngineConfig,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get state(): ConvState {
    return this.actor.getSnapshot().value as ConvState;
  }
  get person(): PersonRecord {
    return this.record;
  }
  get currentCallId(): string {
    return this.callId;
  }
  get isEnded(): boolean {
    return this.ended || this.state === "ENDED";
  }
  get transcriptSoFar(): readonly Turn[] {
    return this.transcript;
  }

  async startCall(personId: string): Promise<TurnResult> {
    const t0 = Date.now();
    this.record = await this.store.load(personId);
    this.callId = randomUUID();
    this.startedAt = this.now();
    this.transcript = [];
    this.routes = [];
    this.analyses = [];
    this.maxRisk = 0;
    this.ended = false;
    this.askedFollowUps.clear();
    this.memoryTurnIndex.clear();
    this.forgotThisCall = false;
    this.carriedRisk = 0;
    this.pending = NO_BACKGROUND;
    this.systemPrompt = buildSystemPrompt(this.record.profile);
    this.actor = createActor(conversationMachine, { input: { maxTurns: this.config.maxTurns } });
    this.actor.start();

    // Trend check: compare the person to themselves before the call starts.
    this.trend = computeTrend(this.record.calls);
    let alert: Alert | null = null;
    if (this.trend.level >= 2) {
      alert = this.makeAlert(this.trend.level, "attention", "trend", [this.trend.reason ?? "trend"], null);
      await this.alerts.raise(alert);
    }

    const result = await this.respond("OPENING", null, null, [], { route: 0 }, t0);
    result.alert = alert;
    return result;
  }

  async personSays(utterance: string): Promise<TurnResult> {
    if (this.isEnded) throw new Error("Call already ended");
    // The previous turn's slow path normally finished while the person was talking.
    await this.pending;

    const t0 = Date.now();
    const errors: string[] = [];
    this.transcript.push({ speaker: "person", text: utterance });
    const personTurnIndex = this.transcript.length - 1;

    const memCtx = relevantMemory(this.record, this.now());
    const brief = memoryBrief(memCtx, this.callId);
    const analyzeInput = {
      profile: this.record.profile,
      utterance,
      recentTurns: this.transcript.slice(0, -1),
      memoryBrief: brief,
    };

    // Fast path, step 1: route (intent, risk, mood). Small output.
    let route: Route | null = null;
    const tr = Date.now();
    try {
      route = await this.llm.route(analyzeInput);
      this.routes.push(route);
    } catch (err) {
      errors.push(`route: ${(err as Error).message}`);
    }
    const routeMs = Date.now() - tr;

    // Step 4: safety. Rules run even when the LLM failed; a late finding from the slow path carries over.
    const safety = decideRisk(utterance, route);
    if (this.carriedRisk > safety.level) {
      safety.reasons.push(`carried from previous turn's full analysis: L${this.carriedRisk}`);
      safety.level = this.carriedRisk;
    }
    this.carriedRisk = 0;
    if (safety.level > this.maxRisk) this.maxRisk = safety.level;

    let alert: Alert | null = null;
    if (safety.level >= 2) {
      alert = this.makeAlert(safety.level, safety.level === 3 ? "emergency" : "attention", "turn", safety.reasons, utterance);
      await this.alerts.raise(alert);
    }

    // "Forget" is handled on the fast path: the reply must already respect it.
    let memoryDeleted: MemoryItem[] = [];
    const isForget = route?.intent === "request_forget";
    if (isForget) {
      memoryDeleted = route?.forgetRequest ? forget(this.record, route.forgetRequest) : [];
      this.redactForgotten(memoryDeleted);
    }

    // Steps 2 + 5: the machine decides the next state.
    const previousState = this.state;
    this.actor.send({
      type: "TURN",
      intent: route?.intent ?? "unclear",
      risk: safety.level,
      meaningfulTopic: route?.meaningfulTopic ?? false,
    });

    const result = await this.respond(previousState, route, safety, memoryDeleted, { route: routeMs }, t0);
    result.alert = alert;
    result.errors.unshift(...errors);

    // Slow path: full analysis and memory, after the reply is out.
    if (!isForget) {
      result.background = this.pending = this.backgroundAnalysis(analyzeInput, personTurnIndex, safety.level, utterance);
    }

    if (this.state === "ENDED") await this.endCall("closing");
    return result;
  }

  /** Post-call processing: summary for trends, save memory. */
  async endCall(endedBy: "closing" | "emergency" | "manual" = "manual") {
    await this.pending;
    if (this.ended) return this.record.calls.at(-1)!;
    if (this.state !== "ENDED") this.actor.send({ type: "HANG_UP" });
    this.ended = true;
    const personTurns = this.transcript.filter((t) => t.speaker === "person");
    const moods = this.routes.map((r) => moodScore(r.mood));
    const summary = {
      callId: this.callId,
      startedAt: this.startedAt.toISOString(),
      endedAt: this.now().toISOString(),
      turns: personTurns.length,
      avgMood: moods.length ? moods.reduce((a, b) => a + b, 0) / moods.length : 0,
      avgUtteranceLength: personTurns.length
        ? personTurns.reduce((a, t) => a + t.text.length, 0) / personTurns.length
        : 0,
      maxRisk: this.maxRisk,
      topics: Array.from(new Set(this.analyses.flatMap((a) => a.topics))),
      endedBy: this.maxRisk === 3 ? ("emergency" as const) : endedBy,
    };
    this.record.calls.push(summary);
    await this.store.save(this.record);
    return summary;
  }

  // ---------- internals ----------

  private async backgroundAnalysis(
    input: Parameters<LLMAdapter["analyze"]>[0],
    personTurnIndex: number,
    decidedLevel: RiskLevel,
    utterance: string,
  ): Promise<BackgroundResult> {
    const t = Date.now();
    try {
      const analysis = await this.llm.analyze(input);
      this.analyses.push(analysis);
      const memoryAdded = applyCandidates(this.record, analysis.memoryCandidates, this.callId, this.now());
      for (const m of memoryAdded) this.memoryTurnIndex.set(m.id, personTurnIndex);

      // Second opinion on risk. It can only raise the level.
      let lateAlert: Alert | null = null;
      const lateLevel = riskFromLabel(analysis.riskSuggestion);
      if (lateLevel > decidedLevel) {
        if (lateLevel > this.maxRisk) this.maxRisk = lateLevel;
        // Only level 2+ carries into the next turn. A late "mild" (1) is recorded for the
        // call summary and trends, but must not push a cheerful next turn into SUPPORT.
        if (lateLevel >= 2) {
          this.carriedRisk = lateLevel;
          const reasons = [
            `late: full analysis rated L${lateLevel} after the reply (fast path had L${decidedLevel})`,
            ...analysis.riskSignals.map((s) => `${s.category} "${s.quote}"`),
          ];
          lateAlert = this.makeAlert(lateLevel, lateLevel === 3 ? "emergency" : "attention", "turn", reasons, utterance);
          await this.alerts.raise(lateAlert);
        }
      }
      return { analysis, memoryAdded, lateAlert, ms: Date.now() - t, error: null };
    } catch (err) {
      return { analysis: null, memoryAdded: [], lateAlert: null, ms: Date.now() - t, error: (err as Error).message };
    }
  }

  private async respond(
    previousState: ConvState,
    route: Route | null,
    safety: SafetyDecision | null,
    memoryDeleted: MemoryItem[],
    timing: { route: number },
    t0: number,
  ): Promise<TurnResult> {
    const errors: string[] = [];
    const state = this.state;
    const memCtx = relevantMemory(this.record, this.now());
    const pendingFollowUps = memCtx.followUps.filter(
      (m) => m.sourceCallId !== this.callId && !this.askedFollowUps.has(m.id),
    );

    // Step 5: goal for the next reply.
    const goal = planGoal({
      state,
      previousState,
      profile: this.record.profile,
      analysis: route,
      safety,
      isFirstCallEver: this.record.calls.length === 0,
      pendingFollowUps: pendingFollowUps.map((m) => m.followUp!),
      trend: this.trend,
      forgotten: memoryDeleted.length,
    });
    if ((goal.kind === "follow_up" || goal.kind === "converse") && pendingFollowUps[0]) {
      this.askedFollowUps.add(pendingFollowUps[0].id);
    }

    // Step 6: phrase (or scripted). Step 7: validate.
    let reply: string;
    let usedFallback = false;
    let validation: Validation = { ok: true, issues: [] };
    let firstTextAt = 0;
    const tr = Date.now();
    if (goal.scripted) {
      reply = goal.scripted;
      firstTextAt = Date.now();
    } else {
      try {
        reply = await this.llm.reply(
          {
            profile: this.record.profile,
            systemPrompt: this.systemPrompt,
            transcript: this.transcript,
            goal,
            memoryBrief: memoryBrief(memCtx, this.callId),
            callNotes: this.callNotes(),
          },
          { onFirstText: () => (firstTextAt = Date.now()) },
        );
        validation = validateReply(reply, goal);
        if (!validation.ok) {
          reply = fallbackReply(goal, this.record.profile);
          usedFallback = true;
        }
      } catch (err) {
        errors.push(`reply: ${(err as Error).message}`);
        reply = fallbackReply(goal, this.record.profile);
        usedFallback = true;
      }
    }
    const done = Date.now();
    this.transcript.push({ speaker: "agent", text: reply });

    return {
      reply,
      state,
      previousState,
      goal,
      route,
      safety,
      memoryDeleted,
      alert: null,
      validation,
      usedFallback,
      errors,
      latencyMs: {
        route: timing.route,
        firstText: (firstTextAt || done) - t0,
        reply: done - tr,
        total: done - t0,
      },
      background: NO_BACKGROUND,
    };
  }

  /**
   * "Forget it" means the content leaves the model's view too, not only storage:
   * the person turn it came from, the agent reply right after it, and the request itself.
   */
  private redactForgotten(deleted: MemoryItem[]) {
    const REDACTED = "(קטע שהוסר לבקשת האדם)";
    for (const m of deleted) {
      const idx = this.memoryTurnIndex.get(m.id);
      if (idx === undefined) continue;
      if (this.transcript[idx]?.speaker === "person") this.transcript[idx] = { speaker: "person", text: REDACTED };
      if (this.transcript[idx + 1]?.speaker === "agent") this.transcript[idx + 1] = { speaker: "agent", text: REDACTED };
    }
    this.transcript[this.transcript.length - 1] = { speaker: "person", text: "(ביקש/ה לשכוח משהו שסיפר/ה קודם)" };
    this.forgotThisCall = true;
  }

  /** What the model must know about this call that is not in the goal. */
  private callNotes(): string {
    const asked = this.transcript.filter((t) => t.speaker === "agent").flatMap((t) => extractQuestions(t.text));
    const notes: string[] = [];
    if (asked.length) {
      notes.push(`שאלות שכבר שאלת בשיחה הזאת. אל תשאלי אותן שוב, גם לא בניסוח אחר:\n${asked.map((q) => `- ${q}`).join("\n")}`);
    }
    notes.push("אל תשאלי על משהו שהאדם כבר סיפר עליו זה עתה. הגיבי למה שנאמר, ואם יש שאלה, שתהיה על פרט חדש.");
    if (this.forgotThisCall) {
      notes.push("המערכת כבר מחקה מהזיכרון את מה שהאדם ביקש לשכוח. זה נמחק באמת. אל תזכירי את זה, אל תתקני ואל תסבירי.");
    }
    return notes.join("\n\n");
  }

  private makeAlert(
    level: RiskLevel,
    priority: Alert["priority"],
    source: Alert["source"],
    reasons: string[],
    utterance: string | null,
  ): Alert {
    return {
      at: this.now().toISOString(),
      personId: this.record.profile.id,
      callId: this.callId,
      level,
      priority,
      source,
      reasons,
      utterance,
    };
  }
}
