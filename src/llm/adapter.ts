import type { Analysis, PersonProfile, Route, Turn } from "../types.js";
import type { Goal } from "../engine/planner.js";

/**
 * The LLM is a component, not the system. Any provider that implements this
 * interface can be swapped in without touching the conversation engine.
 *
 * Three jobs, so each can use its own model and sit on the right path:
 * - route   (critical path): intent, risk, mood. Small output, must be fast.
 * - reply   (critical path): the words. Streamed; time to first text matters on the phone.
 * - analyze (background):    full analysis with memory candidates, after the reply.
 */
export interface MemoryRefItem {
  ref: string;
  text: string;
  category: string;
  followUp: string | null;
}

export interface AnalyzeInput {
  profile: PersonProfile;
  utterance: string;
  recentTurns: Turn[];
  memoryBrief: string;
  /** The call's date in Israel, YYYY-MM-DD, so memory never says "today" (slow path only). */
  today?: string;
  /** Active memory items with short refs, so the analysis can update or retire them (slow path only). */
  memoryItems?: MemoryRefItem[];
}

export interface SelectForgetInput {
  /** What the person asked to forget, in Hebrew. */
  request: string;
  items: MemoryRefItem[];
}

export interface ReplyInput {
  profile: PersonProfile;
  systemPrompt: string;
  transcript: Turn[];
  goal: Goal;
  memoryBrief: string;
  /** Facts about this call the model must respect: questions already asked, what was forgotten. */
  callNotes: string;
}

export interface ReplyOptions {
  /** Called once, when the first text of the reply arrives (streaming). */
  onFirstText?: () => void;
}

export interface LLMAdapter {
  readonly name: string;
  route(input: AnalyzeInput): Promise<Route>;
  analyze(input: AnalyzeInput): Promise<Analysis>;
  reply(input: ReplyInput, opts?: ReplyOptions): Promise<string>;
  /**
   * Optional, only on "forget" turns: which memory items (refs) the request is about.
   * Without it, or when it fails or returns nothing, the engine's rules decide.
   */
  selectForget?(input: SelectForgetInput): Promise<string[]>;
}
