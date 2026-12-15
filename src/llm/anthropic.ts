import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { AnalysisSchema, RouteSchema, type Analysis, type Route, type Turn } from "../types.js";
import { ANALYZER_SYSTEM, FORGET_SYSTEM, ROUTER_SYSTEM } from "../prompts/identity.js";
import type { AnalyzeInput, LLMAdapter, ReplyInput, ReplyOptions, SelectForgetInput } from "./adapter.js";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** One model setting per job, so route / reply / memory can be tuned apart. */
export interface RoleConfig {
  model: string;
  effort: Effort;
  /** Turn thinking off where the model allows it (Haiku 5.5, Sonnet 5.5). Opus 5.5 always thinks. */
  thinkingOff: boolean;
}

export interface AnthropicAdapterOptions {
  route: RoleConfig;
  reply: RoleConfig;
  memory: RoleConfig;
}

/** Thrown when the model refuses or returns nothing usable; the engine falls back. */
export class LLMUnusableError extends Error {}

// Server-side fallback: if a safety classifier declines on the primary model,
// the API retries on a fallback model by refusal category.
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Thinking setting per model family (see the Claude API docs, thinking table). */
function thinkingFor(role: RoleConfig) {
  if (!role.thinkingOff) return {};
  if (role.model.startsWith("claude-haiku-5-5")) return { thinking: { type: "disabled" as const } };
  if (role.model.startsWith("claude-sonnet-5-5")) return { thinking: { type: "between_tools" as const } };
  return {}; // Opus 5.5 and others: thinking cannot be turned off, effort is the only control
}

/** Fallbacks are supported on the 5.x Opus / Sonnet / Fable models, not on Haiku. */
function fallbackFor(model: string) {
  return model.startsWith("claude-haiku") ? {} : { betas: [FALLBACK_BETA], fallbacks: "default" as const };
}

function transcriptToMessages(transcript: Turn[]): Anthropic.Beta.BetaMessageParam[] {
  // The API needs the first message to be from the user; the agent speaks first on a call.
  const msgs: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: "(השיחה נענתה)" }];
  for (const t of transcript) {
    const role = t.speaker === "person" ? "user" : "assistant";
    const last = msgs[msgs.length - 1];
    if (last && last.role === role && typeof last.content === "string") {
      last.content = `${last.content}\n${t.text}`;
    } else {
      msgs.push({ role, content: t.text });
    }
  }
  // A reply always answers a user turn.
  if (msgs[msgs.length - 1]!.role === "assistant") msgs.push({ role: "user", content: "(שקט על הקו)" });
  return msgs;
}

const ForgetSelectionSchema = z.object({
  refs: z.array(z.string()).describe("Refs of the items the request is about. Empty if none"),
});

function analysisPrompt(input: AnalyzeInput, withMemory: boolean): string {
  const recent = input.recentTurns
    .slice(-6)
    .map((t) => `${t.speaker === "person" ? input.profile.preferredName : "נועה"}: ${t.text}`)
    .join("\n");
  const memory = !withMemory
    ? ""
    : input.memoryItems?.length
      ? `Existing memory items (ref, category, text, open follow-up):\n${input.memoryItems
          .map((m) => `[${m.ref}] (${m.category}) ${m.text}${m.followUp ? ` | follow-up: ${m.followUp}` : ""}`)
          .join("\n")}\n\n`
      : `Known memory about the person:\n${input.memoryBrief}\n\n`;
  const date = withMemory && input.today ? `Call date: ${input.today}\n\n` : "";
  return `${date}${memory}Recent conversation:\n${recent || "(start of call)"}\n\nUtterance to analyze (from ${input.profile.preferredName}):\n${input.utterance}`;
}

export class AnthropicAdapter implements LLMAdapter {
  readonly name: string;
  private readonly client = new Anthropic();

  constructor(private readonly opts: AnthropicAdapterOptions) {
    const { route, reply, memory } = opts;
    this.name =
      route.model === reply.model && reply.model === memory.model
        ? `anthropic:${reply.model}`
        : `anthropic: route=${route.model} reply=${reply.model} memory=${memory.model}`;
  }

  private async structured<S extends z.ZodType>(role: RoleConfig, system: string, schema: S, content: string, maxTokens: number) {
    const response = await this.client.beta.messages.parse({
      model: role.model,
      max_tokens: maxTokens,
      ...fallbackFor(role.model),
      ...thinkingFor(role),
      system,
      output_config: { effort: role.effort, format: betaZodOutputFormat(schema) },
      messages: [{ role: "user", content }],
    });
    if (response.stop_reason === "refusal") throw new LLMUnusableError("refused");
    if (!response.parsed_output) throw new LLMUnusableError(`unparsable (stop_reason=${response.stop_reason})`);
    return response.parsed_output as z.infer<S>;
  }

  /** Critical path: small schema, no memory in the prompt. */
  async route(input: AnalyzeInput): Promise<Route> {
    return this.structured(this.opts.route, ROUTER_SYSTEM, RouteSchema, analysisPrompt(input, false), 2000);
  }

  /** Background: full analysis with memory candidates. */
  async analyze(input: AnalyzeInput): Promise<Analysis> {
    return this.structured(this.opts.memory, ANALYZER_SYSTEM, AnalysisSchema, analysisPrompt(input, true), 4000);
  }

  /** Only on "forget" turns: which items the request is about. Uses the fast route model. */
  async selectForget(input: SelectForgetInput): Promise<string[]> {
    const list = input.items.map((m) => `[${m.ref}] (${m.category}) ${m.text}`).join("\n");
    const out = await this.structured(
      this.opts.route,
      FORGET_SYSTEM,
      ForgetSelectionSchema,
      `Memory items:\n${list || "(none)"}\n\nThe person asked to forget:\n${input.request}`,
      1000,
    );
    const known = new Set(input.items.map((m) => m.ref));
    return out.refs.filter((r) => known.has(r));
  }

  async reply(input: ReplyInput, opts: ReplyOptions = {}): Promise<string> {
    const role = this.opts.reply;
    const messages: Anthropic.Beta.BetaMessageParam[] = [
      ...transcriptToMessages(input.transcript),
      // Mid-conversation system message: the engine's decision for this turn.
      // Kept after the transcript so the cached prefix (system + history) stays stable.
      {
        role: "system",
        content: `מטרת התשובה הבאה: ${input.goal.instruction}\n\nזיכרון רלוונטי:\n${input.memoryBrief}${input.callNotes ? `\n\n${input.callNotes}` : ""}`,
      } as unknown as Anthropic.Beta.BetaMessageParam,
    ];
    // Streamed: on the phone, text-to-speech can start on the first sentence.
    const stream = this.client.beta.messages.stream({
      model: role.model,
      max_tokens: 2000,
      ...fallbackFor(role.model),
      ...thinkingFor(role),
      output_config: { effort: role.effort },
      system: [{ type: "text", text: input.systemPrompt, cache_control: { type: "ephemeral" } }],
      messages,
    });
    let first = true;
    stream.on("text", () => {
      if (first) {
        first = false;
        opts.onFirstText?.();
      }
    });
    const response = await stream.finalMessage();
    if (response.stop_reason === "refusal") throw new LLMUnusableError("reply refused");
    const text = response.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join(" ")
      .trim();
    if (!text) throw new LLMUnusableError(`empty reply (stop_reason=${response.stop_reason})`);
    return text;
  }
}
