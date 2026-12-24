import { z } from "zod";

// ---------- Risk ----------

export const RISK_LABELS = ["routine", "mild", "attention", "emergency"] as const;
export type RiskLabel = (typeof RISK_LABELS)[number];
export type RiskLevel = 0 | 1 | 2 | 3;
/** The person's answer to "do you need help now?" in EMERGENCY. */
export const EMERGENCY_ANSWERS = ["yes", "no", "unclear"] as const;
export type EmergencyAnswer = (typeof EMERGENCY_ANSWERS)[number] | "silence";
export const riskFromLabel = (l: RiskLabel): RiskLevel => RISK_LABELS.indexOf(l) as RiskLevel;

export const SIGNAL_CATEGORIES = [
  "loneliness",
  "low_mood",
  "fatigue",
  "sleep",
  "pain",
  "fall",
  "not_eating",
  "medication",
  "confusion",
  "worthlessness",
  "chest_pain",
  "breathing",
  "stroke_signs",
  "fall_cannot_get_up",
  "suicide",
  "danger",
  "money",
  "mistreatment",
  "dizziness",
  "other",
] as const;
export type SignalCategory = (typeof SIGNAL_CATEGORIES)[number];

// ---------- Memory ----------

export const MEMORY_CATEGORIES = [
  "family",
  "health",
  "hobby",
  "routine",
  "event",
  "preference",
  "avoid_topic",
  "life_story",
  "other",
] as const;
export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];

export const MemoryItemSchema = z.object({
  id: z.string(),
  kind: z.enum(["permanent", "temporary"]),
  category: z.enum(MEMORY_CATEGORIES),
  text: z.string(),
  followUp: z.string().nullable(),
  sourceCallId: z.string(),
  createdAt: z.string(),
  expiresAt: z.string().nullable(),
  confidence: z.number(),
  /** retired: no longer true or relevant (set by the analysis); deleted: the person asked to forget it. */
  status: z.enum(["active", "expired", "deleted", "retired"]),
  updatedAt: z.string().nullable().optional(),
  /** How many calls asked this follow-up, and the last one. A follow-up is asked at most twice, never in two calls in a row. */
  followUpAsks: z.number().optional(),
  followUpLastCallId: z.string().nullable().optional(),
});
export type MemoryItem = z.infer<typeof MemoryItemSchema>;

export const MEMORY_UPDATE_ACTIONS = ["update", "retire", "follow_up_answered"] as const;
export type MemoryUpdateAction = (typeof MEMORY_UPDATE_ACTIONS)[number];

export const MOOD_LABELS = ["very_low", "low", "neutral", "good", "very_good"] as const;
export type MoodLabel = (typeof MOOD_LABELS)[number];
export const moodScore = (m: MoodLabel): number => MOOD_LABELS.indexOf(m) - 2; // -2..+2

export const CallSummarySchema = z.object({
  callId: z.string(),
  startedAt: z.string(),
  endedAt: z.string(),
  turns: z.number(),
  avgMood: z.number(),
  avgUtteranceLength: z.number(),
  maxRisk: z.number(),
  topics: z.array(z.string()),
  endedBy: z.enum(["closing", "emergency", "manual"]),
  /** The person's words when they asked Noa not to tell someone, with no risk signal. Left out of any family report. */
  privateRequests: z.array(z.string()).optional(),
});
export type CallSummary = z.infer<typeof CallSummarySchema>;

export const PersonProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  preferredName: z.string(),
  gender: z.enum(["f", "m"]),
  age: z.number().optional(),
  notes: z.string().optional(),
});
export type PersonProfile = z.infer<typeof PersonProfileSchema>;

export const PersonRecordSchema = z.object({
  profile: PersonProfileSchema,
  memories: z.array(MemoryItemSchema),
  calls: z.array(CallSummarySchema),
});
export type PersonRecord = z.infer<typeof PersonRecordSchema>;

// ---------- LLM analysis (structured output, validated with Zod) ----------

export const INTENTS = [
  "share_positive",
  "share_negative",
  "share_neutral",
  "answer",
  "question_to_agent",
  "ask_if_human",
  "ask_advice",
  "wants_to_end",
  "not_available",
  "request_forget",
  "small_talk",
  "unclear",
] as const;
export type Intent = (typeof INTENTS)[number];

export const AnalysisSchema = z.object({
  intent: z.enum(INTENTS),
  summary: z.string().describe("One short Hebrew sentence: what the person said"),
  mood: z.enum(MOOD_LABELS),
  topics: z.array(z.string()).describe("Short Hebrew topic names mentioned"),
  meaningfulTopic: z.boolean().describe("True if the person opened a personal topic worth going deeper on"),
  riskSuggestion: z.enum(RISK_LABELS),
  riskSignals: z.array(
    z.object({
      category: z.enum(SIGNAL_CATEGORIES),
      quote: z.string().describe("The exact words from the person that show the signal"),
    }),
  ),
  memoryCandidates: z.array(
    z.object({
      kind: z.enum(["permanent", "temporary"]),
      category: z.enum(MEMORY_CATEGORIES),
      text: z.string().describe("The fact in one short Hebrew sentence, only what the person said"),
      followUp: z.string().nullable().describe("Hebrew question to ask in a later call, or null"),
      daysValid: z.number().nullable().describe("For temporary items: days until it expires"),
      confidence: z.number().describe("0 to 1"),
    }),
  ),
  memoryUpdates: z
    .array(
      z.object({
        ref: z.string().describe("The ref of an existing memory item, e.g. m3"),
        action: z.enum(MEMORY_UPDATE_ACTIONS),
        text: z.string().nullable().describe("For update: the new Hebrew text. Else null"),
        reason: z.string().describe("Short, in Hebrew: what the person said that changes it"),
      }),
    )
    .describe("Changes to existing memory items, based only on what the person said in this utterance. Empty if none"),
  forgetRequest: z.string().nullable().describe("If the person asked to forget something: what, in Hebrew. Else null"),
  emergencyAnswer: z
    .enum(EMERGENCY_ANSWERS)
    .nullable()
    .describe("Only when the agent's last line asked whether the person needs help now: yes, no, or unclear. Else null"),
});
export type Analysis = z.infer<typeof AnalysisSchema>;

/**
 * Fast path: only what the engine needs to pick the state, the risk, and the
 * goal before it can answer. Memory extraction runs later, off the critical path.
 */
export const RouteSchema = AnalysisSchema.pick({
  intent: true,
  mood: true,
  meaningfulTopic: true,
  riskSuggestion: true,
  riskSignals: true,
  forgetRequest: true,
  emergencyAnswer: true,
});
export type Route = z.infer<typeof RouteSchema>;

/** What the safety engine reads from either the route or the full analysis. */
export type RiskView = Pick<Analysis, "riskSuggestion" | "riskSignals">;

// ---------- Conversation ----------

export type Speaker = "agent" | "person";
export interface Turn {
  speaker: Speaker;
  text: string;
}

export interface SafetyDecision {
  level: RiskLevel;
  ruleLevel: RiskLevel;
  llmLevel: RiskLevel;
  source: "rules" | "llm" | "both" | "none";
  reasons: string[];
  categories: SignalCategory[];
}

export interface Alert {
  at: string;
  personId: string;
  callId: string;
  level: RiskLevel;
  priority: "attention" | "emergency";
  source: "turn" | "trend" | "verification";
  reasons: string[];
  utterance: string | null;
  /** For source "verification": the person's answer to "do you need help now?". */
  verification?: EmergencyAnswer;
}
