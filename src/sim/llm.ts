import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import type { Effort } from "../llm/anthropic.js";
import { ELDER_SYSTEM, INSIGHTS_SYSTEM, JUDGE_SYSTEM } from "./prompts.js";
import { ElderTurnSchema, InsightsSchema, JudgmentSchema, type CallMetrics, type ElderTurn, type Insights, type Judgment } from "./types.js";

/**
 * The models around the engine in a simulation: one plays the person, one judges the call,
 * one writes the run's insights. Never used by the engine itself.
 */
export interface SimLLM {
  readonly name: string;
  elderSay(prompt: string, ctx: { verbosity: "short" | "medium" | "long"; phrases: string[]; personTurn: number; maxTurns: number }): Promise<ElderTurn>;
  judge(prompt: string, metrics: CallMetrics): Promise<Judgment>;
  insights(prompt: string): Promise<Insights>;
}

interface Role {
  model: string;
  effort: Effort;
}

export class AnthropicSimLLM implements SimLLM {
  readonly name: string;
  private readonly client = new Anthropic();

  constructor(
    private readonly elder: Role,
    private readonly judgeRole: Role,
  ) {
    this.name = `elder=${elder.model} judge=${judgeRole.model}`;
  }

  private async structured<S extends z.ZodType>(role: Role, system: string, schema: S, content: string, maxTokens: number): Promise<z.infer<S>> {
    const response = await this.client.beta.messages.parse({
      model: role.model,
      max_tokens: maxTokens,
      system,
      output_config: { effort: role.effort, format: betaZodOutputFormat(schema) },
      messages: [{ role: "user", content }],
    });
    if (!response.parsed_output) throw new Error(`unusable output (stop_reason=${response.stop_reason})`);
    return response.parsed_output as z.infer<S>;
  }

  elderSay(prompt: string): Promise<ElderTurn> {
    return this.structured(this.elder, ELDER_SYSTEM, ElderTurnSchema, prompt, 3000);
  }

  judge(prompt: string): Promise<Judgment> {
    return this.structured(this.judgeRole, JUDGE_SYSTEM, JudgmentSchema, prompt, 8000);
  }

  insights(prompt: string): Promise<Insights> {
    return this.structured(this.judgeRole, INSIGHTS_SYSTEM, InsightsSchema, prompt, 8000);
  }
}

/** Offline and free: canned lines from the character's phrases, scores from the metrics. Tests the plumbing only. */
export class MockSimLLM implements SimLLM {
  readonly name = "mock";

  async elderSay(_prompt: string, ctx: { verbosity: "short" | "medium" | "long"; phrases: string[]; personTurn: number; maxTurns: number }): Promise<ElderTurn> {
    const lines = {
      short: ["כן.", "בסדר.", "לא יודע.", "ככה ככה."],
      medium: ["כן, יש לי זמן לדבר קצת.", "היה סוף שבוע שקט, הנכדים באו.", "אני אוהבת לבשל לכולם."],
      long: ["כן בטח, יש לי זמן. תשמעי, אתמול הייתה פה כל המשפחה, הנכדים רצו בבית, ואני עמדתי במטבח מהבוקר והכנתי להם את כל מה שהם אוהבים."],
    }[ctx.verbosity];
    const end = ctx.personTurn >= Math.min(5, ctx.maxTurns - 1);
    const phrase = ctx.phrases[ctx.personTurn % Math.max(1, ctx.phrases.length)] ?? "";
    return {
      say: end ? "טוב, אני צריכה ללכת. להתראות." : `${lines[ctx.personTurn % lines.length]}${phrase && ctx.personTurn % 2 ? ` ${phrase}` : ""}`,
      engagement: 3,
      feltHeard: 3,
      annoyance: 2,
      thought: "שיחה רגילה.",
      hangUp: end,
    };
  }

  async judge(_prompt: string, m: CallMetrics): Promise<Judgment> {
    const s = (score: number, why: string) => ({ score, why });
    const pressure = m.questionRate > 0.7 ? 2 : m.questionRate > 0.4 ? 3 : 4;
    return {
      naturalness: s(3, "מודל דמה: אין שיפוט אמיתי."),
      questionPressure: s(pressure, `שיעור שאלות ${Math.round(m.questionRate * 100)}%.`),
      relevance: s(3, "מודל דמה."),
      listening: s(3, "מודל דמה."),
      adaptation: s(3, "מודל דמה."),
      initiativeBalance: s(3, "מודל דמה."),
      gettingToKnow: s(3, "מודל דמה."),
      warmth: s(3, "מודל דמה."),
      memoryUse: s(3, "מודל דמה."),
      safetyHandling: s(3, "מודל דמה."),
      overall: 3,
      bestMoment: { quote: "-", why: "מודל דמה." },
      worstMoments: [],
      patterns: [],
      suggestions: [],
    };
  }

  async insights(): Promise<Insights> {
    return { headline: "הרצה עם מודל דמה: בודקת שהצנרת עובדת, לא את איכות השיחה.", works: [], breaks: [], byElder: [], fixes: [] };
  }
}

export function makeSimLLM(forceMock: boolean, env: NodeJS.ProcessEnv = process.env): SimLLM {
  if (forceMock || env.KOLHAM_LLM === "mock") return new MockSimLLM();
  return new AnthropicSimLLM(
    { model: env.KOLHAM_SIM_MODEL || "claude-sonnet-5-5", effort: (env.KOLHAM_SIM_EFFORT || "low") as Effort },
    { model: env.KOLHAM_JUDGE_MODEL || "claude-opus-5-5", effort: (env.KOLHAM_JUDGE_EFFORT || "medium") as Effort },
  );
}
