import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { LLMAdapter } from "./llm/adapter.js";
import { AnthropicAdapter, type Effort, type RoleConfig } from "./llm/anthropic.js";
import { MockAdapter } from "./llm/mock.js";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DATA_DIR = path.join(ROOT, "data");
export const PERSONAS_DIR = path.join(ROOT, "personas");
export const SCENARIOS_DIR = path.join(ROOT, "scenarios");

export const MAX_TURNS = Number(process.env.KOLHAM_MAX_TURNS ?? 30);

/**
 * Per-role settings. Each role falls back to the shared KOLHAM_MODEL / KOLHAM_EFFORT:
 *   KOLHAM_ROUTE_MODEL,  KOLHAM_ROUTE_EFFORT,  KOLHAM_ROUTE_THINKING=off
 *   KOLHAM_REPLY_MODEL,  KOLHAM_REPLY_EFFORT,  KOLHAM_REPLY_THINKING=off
 *   KOLHAM_MEMORY_MODEL, KOLHAM_MEMORY_EFFORT, KOLHAM_MEMORY_THINKING=off
 */
function role(prefix: "ROUTE" | "REPLY" | "MEMORY", env: NodeJS.ProcessEnv): RoleConfig {
  return {
    model: env[`KOLHAM_${prefix}_MODEL`] || env.KOLHAM_MODEL || "claude-opus-5-5",
    effort: (env[`KOLHAM_${prefix}_EFFORT`] || env.KOLHAM_EFFORT || "low") as Effort,
    thinkingOff: (env[`KOLHAM_${prefix}_THINKING`] || env.KOLHAM_THINKING) === "off",
  };
}

export function makeLLM(forceMock = false, env: NodeJS.ProcessEnv = process.env): LLMAdapter {
  const provider = forceMock ? "mock" : (env.KOLHAM_LLM ?? "anthropic");
  if (provider === "mock") return new MockAdapter();
  return new AnthropicAdapter({ route: role("ROUTE", env), reply: role("REPLY", env), memory: role("MEMORY", env) });
}
