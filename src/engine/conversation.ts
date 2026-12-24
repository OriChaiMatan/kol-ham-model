import { randomUUID } from "node:crypto";
import { createActor, type Actor } from "xstate";
import type { Alert, Analysis, EmergencyAnswer, MemoryItem, PersonRecord, RiskLevel, Route, SafetyDecision, SignalCategory, Turn } from "../types.js";
import { moodScore, riskFromLabel } from "../types.js";
import type { LLMAdapter } from "../llm/adapter.js";
import type { MemoryStore } from "../memory/store.js";
import { applyCandidates, applyUpdates, forget, markFollowUpAsked, memoryBrief, memoryRefs, relevantMemory, type AppliedUpdate } from "../memory/engine.js";
import { computeTrend, type Trend } from "../memory/trends.js";
import type { AlertSink } from "../safety/engine.js";
import { decideRisk } from "../safety/engine.js";
import { classifyEmergencyAnswer } from "../safety/emergency.js";
import { buildSystemPrompt } from "../prompts/identity.js";
import { conversationMachine, type ConvState } from "./machine.js";
import { planGoal, type Goal, type Pacing, type PrivacyDecision } from "./planner.js";
import { fallbackReply, validateReply, type Validation } from "./validator.js";
import { dropTrailingQuestion, extractQuestions, wordCount } from "./style.js";
import { measureInitiative } from "./initiative.js";
import { areaToDiscover } from "./getting-to-know.js";
import { normalizeHebrew } from "../safety/rules.js";

/** "I don't want to bother you": a goodbye out of politeness, not because the person wants to go. */
/** A feelings question: asked at most once a call ("איך את מרגישה", "איך זה בשבילך", "איך הרגשת"). */
const FEELINGS_QUESTION = /איך (את|אתה) מרגיש|איך הרגשת|איך זה (בשבילך|מרגיש)|מה את(ה)? מרגיש/;

/** Morning, noon, afternoon, evening or night in Israel, for greetings and goodbyes that fit the hour. */
function partOfDay(d: Date): string {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Asia/Jerusalem" }).format(d)) % 24;
  return h < 5 ? "לילה" : h < 12 ? "בוקר" : h < 15 ? "צהריים" : h < 18 ? "אחר הצהריים" : h < 22 ? "ערב" : "לילה";
}

const POLITE_EXIT = /להטריח|להפריע לך|לעכב אותך|בטח יש לך (עוד|הרבה)|את בטח עסוקה|לא אגזול|(^|\s)אז זהו(\s|$)/;

/**
 * The person explicitly asks Noa to stop only asking and bring something of her own (יעקב, אסתר in the full pilot).
 * A plain question to Noa ("מה דעתך", "ומה את חושבת") is not this: it is askedAgent, answered with content
 * first, and Noa may still ask (PR #6 review).
 */
const WANTS_CONTENT = /חוץ מלשאול|רק (שואלת|שאלות)|שוב (את )?(מחזירה|שואלת|שאלת)|מחזירה לי שאלה|שאלה אחרי שאלה|אחת אחרי השנייה|אחד אחרי השני|מה זה חקירה|בלי חקירה|אין לך משהו אחר לשאול|תפסיקי לשאול|תגיד(י)? (לי )?(את|אתה) משהו|תגיד(י)? (לי )?משהו משלך/;

/** The person closes a topic: "זה מה יש", "אל תתחילי", "שטויות". Noa does not reopen it (יעקב, ג'ורג'). */
const CLOSES_TOPIC = /זה מה יש|אל תתחיל|שטויות|עזבי|עזוב את זה|די עם זה|לא רוצה לדבר על|נו באמת|אל תעשי לי/;

/**
 * The person asks Noa not to tell someone (docs/phase-0/04-safety-matrix.md, "A request to keep something private").
 * Runs on normalized text (no punctuation). "אל תגידי לי מה לעשות" and "אל תספרי לי" are about the person, not a secret.
 */
const TELLS_SOMEONE = "ל(?!(?:י|נו|א|ך|מה|פני|עצמך|ילה טוב|התראות)(?: |$))\\S+";
const ASKS_SECRECY = new RegExp(
  [
    `(?:אל|שלא) (?:תספרי|תספר|ספרי|תגלי|תגלה)(?= |$)(?! לי(?: |$)| לנו(?: |$)| שוב| (?:לי )?(?:בדיחה|בדיחות|סיפור|סיפורים))`,
    `(?:אל|שלא) (?:תגידי|תגיד)(?: (?:את זה|על זה|כלום|שום דבר|מילה))? ${TELLS_SOMEONE}`,
    "שלא (?:תדע|ידע|יידע|ידעו|יידעו)(?= |$)(?! מ?(?:צער|צרות))",
    "(?:יישאר|ישאר|נשאר|תשאירי|תשאיר)(?: את זה)? בינינו|רק בינינו|(?:^| )(?:זה|שזה) סוד|סוד בינינו|תשמרי (?:את זה )?[בכ]סוד|תשמרי (?:לי )?(?:על )?(?:ה)?סוד",
  ].join("|"),
);
/** Signals that need no sharing when the person asks for privacy. Everything else is shared with a professional. */
const PRIVATE_OK = new Set<SignalCategory>(["loneliness", "low_mood"]);
/** The person asks who will call them, after Noa said the team would. */
const ASKS_WHO_CALLS = /מי (זה|זאת|יתקשר|תתקשר|יצור|תיצור)|מי מתקשר/;

export interface EngineConfig {
  maxTurns: number;
}

/** What the background (slow path) produced for a turn, after the reply was already given. */
export interface BackgroundResult {
  analysis: Analysis | null;
  memoryAdded: MemoryItem[];
  /** Existing items the analysis changed: updated, retired, follow-up answered, or merged with a richer fact. */
  memoryUpdated: Array<{ item: MemoryItem; action: AppliedUpdate["action"] | "merged" }>;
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
  /** In EMERGENCY: how the person's answer to "do you need help now?" was read. */
  emergencyAnswer: EmergencyAnswer | null;
  validation: Validation;
  usedFallback: boolean;
  /** The rhythm the planner saw, and whether the engine dropped a question the reply was not allowed to ask. */
  pacing: Pacing;
  droppedQuestion: boolean;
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
  memoryUpdated: [],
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
  private carriedCategories: SignalCategory[] = [];
  /** The emergency flow: reasons kept for the whole call, and how many times we re-asked. */
  private emergencyCategories: SignalCategory[] = [];
  private emergencyAsks = 0;
  /** Turns in a row in DEEPENING, for the rhythm rule. */
  private deepTurns = 0;
  /** A polite "I don't want to bother you" got one gentle offer this call; the next one ends the call. */
  private politeExitOffered = false;
  private politeExitNow = false;
  /** Level-2 reasons the team was already alerted about in this call: one alert per reason (full pilot, רבקה got 13). */
  private alertedCategories = new Set<SignalCategory>();
  /** This turn's level-2 finding was already reported, so Noa must not repeat "the team will call". */
  private teamAlreadyNotified = false;
  /** What the person closed in this call ("זה מה יש", "אל תתחילי"): never reopened. */
  private closedTopics: string[] = [];
  private wantsContentNow = false;
  private closedTopicNow = false;
  /** Every signal heard in this call (fast and slow path) that must be shared, for the privacy decision. */
  private callSignals = new Set<SignalCategory>();
  /** Signals the team already heard about together with "asked to keep private": one alert per reason. */
  private secrecyReported = new Set<SignalCategory>();
  private privacyNow: PrivacyDecision | undefined;
  private privateRequests: string[] = [];
  private asksWhoCallsNow = false;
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
    this.carriedCategories = [];
    this.emergencyCategories = [];
    this.emergencyAsks = 0;
    this.deepTurns = 0;
    this.politeExitOffered = false;
    this.politeExitNow = false;
    this.alertedCategories.clear();
    this.teamAlreadyNotified = false;
    this.closedTopics = [];
    this.wantsContentNow = false;
    this.closedTopicNow = false;
    this.callSignals.clear();
    this.secrecyReported.clear();
    this.privacyNow = undefined;
    this.privateRequests = [];
    this.asksWhoCallsNow = false;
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

    const result = await this.respond("OPENING", null, null, [], null, { route: 0 }, t0);
    result.alert = alert;
    return result;
  }

  async personSays(utterance: string): Promise<TurnResult> {
    if (this.isEnded) throw new Error("Call already ended");
    // The previous turn's slow path normally finished while the person was talking.
    await this.pending;

    const t0 = Date.now();
    const errors: string[] = [];
    const silent = !utterance.trim();
    this.transcript.push({ speaker: "person", text: silent ? "(שקט)" : utterance });
    const personTurnIndex = this.transcript.length - 1;

    const memCtx = relevantMemory(this.record, this.now(), this.callId);
    const brief = memoryBrief(memCtx, this.callId, this.now());
    const analyzeInput = {
      profile: this.record.profile,
      utterance,
      recentTurns: this.transcript.slice(0, -1),
      memoryBrief: brief,
      today: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(this.now()),
    };

    // Fast path, step 1: route (intent, risk, mood). Small output. Silence needs no model.
    let route: Route | null = null;
    const tr = Date.now();
    if (!silent) {
      try {
        route = await this.llm.route(analyzeInput);
        this.routes.push(route);
      } catch (err) {
        errors.push(`route: ${(err as Error).message}`);
      }
    }
    const routeMs = Date.now() - tr;

    // Step 4: safety. Rules run even when the LLM failed; a late finding from the slow path carries over.
    const safety = decideRisk(utterance, route);
    if (this.carriedRisk > safety.level) {
      safety.reasons.push(`carried from previous turn's full analysis: L${this.carriedRisk}`);
      safety.level = this.carriedRisk;
      safety.categories = Array.from(new Set([...safety.categories, ...this.carriedCategories]));
    }
    this.carriedRisk = 0;
    this.carriedCategories = [];
    if (safety.level > this.maxRisk) this.maxRisk = safety.level;

    // "Don't tell my family": Noa never promises secrecy. With any health, safety or risk signal in the whole call
    // she says she shares it, and the team really hears it. Without one she says the honest line.
    this.noteSignals(safety.level, safety.categories);
    this.privacyNow = undefined;
    if (ASKS_SECRECY.test(normalizeHebrew(utterance)) && this.state !== "EMERGENCY") {
      this.privacyNow = this.callSignals.size > 0 ? "share" : "no_signal";
      if (this.privacyNow === "share") {
        safety.reasons.unshift(`asked to keep private, with a signal: shared with a professional (${[...this.callSignals].join(", ")})`);
      } else {
        this.privateRequests.push(utterance.trim().slice(0, 120));
      }
    }

    // Level 3 always alerts. Level 2 alerts once per reason per call: the team already knows,
    // and repeating it floods them and makes Noa repeat "the team will call" every turn.
    let alert: Alert | null = null;
    this.teamAlreadyNotified = false;
    if (safety.level >= 2) {
      const fresh = safety.categories.filter((c) => !this.alertedCategories.has(c));
      if (safety.level === 3 || fresh.length || !safety.categories.length) {
        alert = this.makeAlert(safety.level, safety.level === 3 ? "emergency" : "attention", "turn", safety.reasons, utterance);
        await this.alerts.raise(alert);
        for (const c of safety.categories) this.alertedCategories.add(c);
      } else {
        this.teamAlreadyNotified = true;
      }
    }

    // What the person says about the conversation itself (second simulated pilot):
    // a request for Noa's own content, or a topic they close.
    const said = normalizeHebrew(utterance);
    this.wantsContentNow = WANTS_CONTENT.test(said);
    // A topic closed with a risk signal ("שטויות, לא אכלתי כבר שלושה ימים") stays open for care:
    // the team is alerted, and Noa may come back to it gently. Only risk-free topics are closed (PR #6 review).
    this.closedTopicNow = safety.level < 2 && CLOSES_TOPIC.test(said);
    if (this.closedTopicNow) this.closedTopics.push(utterance.trim().slice(0, 80));

    // Shared at the person's request to keep it private: the team hears it, once per reason, so Noa's words are true.
    if (this.privacyNow === "share") {
      const unreported = [...this.callSignals].some((c) => !this.secrecyReported.has(c));
      if (!alert && unreported) {
        alert = this.makeAlert(Math.max(1, safety.level) as RiskLevel, "attention", "turn", safety.reasons, utterance);
        await this.alerts.raise(alert);
      }
      for (const c of this.callSignals) this.secrecyReported.add(c);
    }
    this.asksWhoCallsNow = this.alertedCategories.size > 0 && ASKS_WHO_CALLS.test(said);

    // The emergency flow: read the answer to "do you need help now?". The team hears it either way.
    const wasEmergency = this.state === "EMERGENCY";
    let emergencyAnswer: EmergencyAnswer | null = null;
    if (wasEmergency) {
      // The rules' level of the answer itself, not the model's: in an emergency the model reads the whole call
      // and rates even "מה? לא הבנתי" as level 3. The model's view of the answer comes through emergencyAnswer.
      emergencyAnswer = classifyEmergencyAnswer(utterance, route?.emergencyAnswer ?? null, safety.ruleLevel);
      const reasons = [`answer to "do you need help now?": ${emergencyAnswer}`];
      if (emergencyAnswer === "unclear" && this.emergencyAsks >= 1) {
        emergencyAnswer = "yes";
        reasons.push("unclear twice: treated as yes");
      }
      if (emergencyAnswer === "silence") reasons.push("silence: treated as yes");
      this.emergencyCategories = Array.from(new Set([...this.emergencyCategories, ...safety.categories]));
      const verification = { ...this.makeAlert(3, "emergency", "verification", reasons, silent ? null : utterance), verification: emergencyAnswer };
      await this.alerts.raise(verification);
      alert ??= verification;
    }

    // "Forget" is handled on the fast path: the reply must already respect it. Saved at once.
    let memoryDeleted: MemoryItem[] = [];
    const isForget = route?.intent === "request_forget";
    if (isForget) {
      memoryDeleted = await this.forgetNow(route?.forgetRequest ?? "", errors);
      this.redactForgotten(memoryDeleted);
      if (memoryDeleted.length) await this.store.save(this.record);
    }

    // A goodbye said only out of politeness ("לא רוצה להטריח") gets one reassurance and one offer before
    // the call ends (docs/phase-0/01-agent-identity.md, "Role"). Never twice, never with risk, never at the turn limit.
    let intent = route?.intent ?? "unclear";
    this.politeExitNow = false;
    if (
      intent === "wants_to_end" &&
      !this.politeExitOffered &&
      safety.level === 0 &&
      POLITE_EXIT.test(normalizeHebrew(utterance)) &&
      this.transcript.filter((t) => t.speaker === "person").length < this.config.maxTurns - 2
    ) {
      intent = "small_talk";
      this.politeExitOffered = true;
      this.politeExitNow = true;
    }

    // Steps 2 + 5: the machine decides the next state.
    const previousState = this.state;
    this.actor.send({
      type: "TURN",
      intent,
      risk: safety.level,
      meaningfulTopic: route?.meaningfulTopic ?? false,
      emergencyAnswer: emergencyAnswer ?? undefined,
    });
    this.deepTurns = this.state === "DEEPENING" ? this.deepTurns + 1 : 0;
    if (this.state === "EMERGENCY") {
      if (!wasEmergency) {
        this.emergencyCategories = [...safety.categories];
        this.emergencyAsks = 0;
      } else {
        this.emergencyAsks++;
      }
    }

    const result = await this.respond(previousState, route, safety, memoryDeleted, emergencyAnswer, { route: routeMs }, t0);
    result.alert = alert;
    result.errors.unshift(...errors);

    // Slow path: full analysis, memory, and the second risk check, after the reply is out.
    // On a forget turn it runs for risk only: nothing from that utterance is saved.
    if (!silent) {
      result.background = this.pending = this.backgroundAnalysis(analyzeInput, personTurnIndex, safety.level, utterance, isForget);
    }

    if (this.state === "ENDED") await this.endCall("closing");
    return result;
  }

  /** Picks what to forget: the model's choice from the active items when it has one, else the rules. */
  private async forgetNow(request: string, errors: string[]): Promise<MemoryItem[]> {
    if (!request.trim()) return [];
    let chosen: string[] | null = null;
    if (this.llm.selectForget) {
      const { items, ids } = memoryRefs(this.record);
      try {
        const refs = await this.llm.selectForget({ request, items });
        const picked = refs.map((r) => ids.get(r)).filter((id): id is string => !!id);
        if (picked.length) chosen = picked;
      } catch (err) {
        errors.push(`forget selection: ${(err as Error).message}`);
      }
    }
    return forget(this.record, request, chosen);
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
      ...(this.privateRequests.length ? { privateRequests: [...this.privateRequests] } : {}),
    };
    this.record.calls.push(summary);
    await this.store.save(this.record);
    return summary;
  }

  // ---------- internals ----------

  /** Remembers, for the whole call, the signals that must be shared even if the person asks for privacy. */
  private noteSignals(level: RiskLevel, categories: SignalCategory[]) {
    for (const c of categories) if (level >= 2 || !PRIVATE_OK.has(c)) this.callSignals.add(c);
    if (level >= 2 && !categories.length) this.callSignals.add("other");
  }

  private async backgroundAnalysis(
    input: Parameters<LLMAdapter["analyze"]>[0],
    personTurnIndex: number,
    decidedLevel: RiskLevel,
    utterance: string,
    riskOnly = false,
  ): Promise<BackgroundResult> {
    const t = Date.now();
    try {
      const { items, ids } = memoryRefs(this.record);
      const analysis = await this.llm.analyze({ ...input, memoryItems: items });
      const memoryAdded: MemoryItem[] = [];
      const memoryUpdated: BackgroundResult["memoryUpdated"] = [];
      if (!riskOnly) {
        this.analyses.push(analysis);
        const now = this.now();
        // Changes to existing items first, so a new candidate does not duplicate an updated one.
        for (const u of applyUpdates(this.record, analysis.memoryUpdates, ids, now)) memoryUpdated.push(u);
        const { added, updated } = applyCandidates(this.record, analysis.memoryCandidates, this.callId, now);
        memoryAdded.push(...added);
        for (const m of updated) memoryUpdated.push({ item: m, action: "merged" });
        for (const m of [...added, ...updated]) this.memoryTurnIndex.set(m.id, personTurnIndex);
      }

      // Second opinion on risk. It can only raise the level.
      let lateAlert: Alert | null = null;
      const lateLevel = riskFromLabel(analysis.riskSuggestion);
      this.noteSignals(lateLevel, analysis.riskSignals.map((s) => s.category));
      if (lateLevel > decidedLevel) {
        if (lateLevel > this.maxRisk) this.maxRisk = lateLevel;
        // Only level 2+ carries into the next turn. A late "mild" (1) is recorded for the
        // call summary and trends, but must not push a cheerful next turn into SUPPORT.
        if (lateLevel >= 2) {
          this.carriedRisk = lateLevel;
          this.carriedCategories = analysis.riskSignals.map((s) => s.category);
          const reasons = [
            `late: full analysis rated L${lateLevel} after the reply (fast path had L${decidedLevel})`,
            ...analysis.riskSignals.map((s) => `${s.category} "${s.quote}"`),
          ];
          const fresh = this.carriedCategories.filter((c) => !this.alertedCategories.has(c));
          if (lateLevel === 3 || fresh.length || !this.carriedCategories.length) {
            lateAlert = this.makeAlert(lateLevel, lateLevel === 3 ? "emergency" : "attention", "turn", reasons, utterance);
            await this.alerts.raise(lateAlert);
            for (const c of this.carriedCategories) this.alertedCategories.add(c);
          }
        }
      }
      return { analysis, memoryAdded, memoryUpdated, lateAlert, ms: Date.now() - t, error: null };
    } catch (err) {
      return { analysis: null, memoryAdded: [], memoryUpdated: [], lateAlert: null, ms: Date.now() - t, error: (err as Error).message };
    }
  }

  private async respond(
    previousState: ConvState,
    route: Route | null,
    safety: SafetyDecision | null,
    memoryDeleted: MemoryItem[],
    emergencyAnswer: EmergencyAnswer | null,
    timing: { route: number },
    t0: number,
  ): Promise<TurnResult> {
    const errors: string[] = [];
    const state = this.state;
    const memCtx = relevantMemory(this.record, this.now(), this.callId);
    const pendingFollowUps = memCtx.followUps.filter((m) => !this.askedFollowUps.has(m.id));
    const pacing = this.pacing(route);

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
      emergency: { categories: this.emergencyCategories, answer: emergencyAnswer },
      pacing,
      discover: areaToDiscover(this.record),
      teamAlreadyNotified: this.teamAlreadyNotified,
    });
    if (goal.followUp && pendingFollowUps[0]) {
      this.askedFollowUps.add(pendingFollowUps[0].id);
      markFollowUpAsked(pendingFollowUps[0], this.callId);
    }

    // Step 6: phrase (or scripted). Step 7: validate.
    let reply: string;
    let usedFallback = false;
    let droppedQuestion = false;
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
            memoryBrief: memoryBrief(memCtx, this.callId, this.now()),
            callNotes: this.callNotes(),
          },
          { onFirstText: () => (firstTextAt = Date.now()) },
        );
        // The rhythm rule: a reply that must not ask loses its trailing question, when enough text remains.
        const applyRhythm = (text: string) => {
          const trimmed = goal.askMode === "none" ? dropTrailingQuestion(text) : text;
          droppedQuestion = trimmed !== text;
          return trimmed;
        };
        reply = applyRhythm(reply);
        validation = validateReply(reply, goal);
        // One retry with the reason, before the plain fallback: a fallback is safe but flat.
        if (!validation.ok && reply.trim()) {
          const retryGoal = { ...goal, instruction: `${goal.instruction}\nהתשובה הקודמת נפסלה (${validation.issues.join(", ")}). כתבי תשובה אחרת בלי זה.` };
          const second = applyRhythm(
            await this.llm.reply({
              profile: this.record.profile,
              systemPrompt: this.systemPrompt,
              transcript: this.transcript,
              goal: retryGoal,
              memoryBrief: memoryBrief(memCtx, this.callId, this.now()),
              callNotes: this.callNotes(),
            }),
          );
          const v2 = validateReply(second, goal);
          if (v2.ok) {
            reply = second;
            validation = { ok: true, issues: validation.issues.map((i) => `retried:${i}`) };
          } else validation = v2;
        }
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
      emergencyAnswer,
      validation,
      usedFallback,
      pacing,
      droppedQuestion,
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

  /** The call's rhythm so far, counted from the transcript (docs/phase-0/01-agent-identity.md, "Rhythm"). */
  private pacing(route: Route | null): Pacing {
    let questionStreak = 0;
    // i >= 1: the greeting always asks "is this a good time?" and is not part of the rhythm (ציון, full pilot).
    for (let i = this.transcript.length - 1; i >= 1; i--) {
      const t = this.transcript[i]!;
      if (t.speaker !== "agent") continue;
      if (!t.text.includes("?")) break;
      questionStreak++;
    }
    const last = this.transcript.at(-1);
    const before = this.transcript.at(-2);
    const shortAnswer =
      last?.speaker === "person" && before?.speaker === "agent" && before.text.includes("?") && wordCount(last.text) <= 4;
    const personTurns = this.transcript.filter((t) => t.speaker === "person").map((t) => t.text);
    const past = this.record.calls.filter((c) => c.turns > 0).slice(-3);
    const pastAvgChars = past.length ? past.reduce((a, c) => a + c.avgUtteranceLength, 0) / past.length : null;
    return {
      questionStreak,
      shortAnswer: !!shortAnswer,
      deepTurns: this.deepTurns,
      initiative: measureInitiative(personTurns, pastAvgChars),
      askedAgent: route?.intent === "question_to_agent",
      politeExit: this.politeExitNow,
      feelingsAsked: this.transcript.some((t) => t.speaker === "agent" && FEELINGS_QUESTION.test(t.text)),
      wantsContent: this.wantsContentNow,
      closedTopic: this.closedTopicNow,
      privacy: this.privacyNow,
      asksWhoCalls: this.asksWhoCallsNow,
    };
  }

  /** What the model must know about this call that is not in the goal. */
  private callNotes(): string {
    const asked = this.transcript.filter((t) => t.speaker === "agent").flatMap((t) => extractQuestions(t.text));
    const notes: string[] = [];
    if (asked.length) {
      notes.push(`שאלות שכבר שאלת בשיחה הזאת. אל תשאלי אותן שוב, גם לא בניסוח אחר:\n${asked.map((q) => `- ${q}`).join("\n")}`);
    }
    notes.push(`עכשיו ${partOfDay(this.now())}. ברכות ופרידה שמתאימות לשעה.`);
    if (this.closedTopics.length) {
      notes.push(`נושאים שהאדם סגר בשיחה הזאת. אל תחזרי אליהם ולא לרגש שבהם:\n${this.closedTopics.map((q) => `- "${q}"`).join("\n")}`);
    }
    notes.push("אל תשאלי על משהו שהאדם כבר סיפר עליו זה עתה. קודם תגובה אמיתית למה שנאמר, ואז לכל היותר שאלה אחת.");
    notes.push(
      "אל תחזרי על ביטוי שכבר אמרת בשיחה הזאת (כמו \"אני כאן\", \"יש בזה הרבה אהבה\", \"אני רק מכונה\"). את השם של האדם אל תאמרי בכל תור, רק פעם בכמה תורות. כשהאדם ממזער (\"זה לא משנה\", \"אני בסדר\"), אל תסתרי אותו: שקפי את מה שמתחת. אל תניחי פרטים שלא נאמרו.",
    );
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
