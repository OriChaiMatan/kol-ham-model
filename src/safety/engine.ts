import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { riskFromLabel, type Alert, type RiskLevel, type RiskView, type SafetyDecision, type SignalCategory } from "../types.js";
import { runRules } from "./rules.js";

/**
 * The Safety Engine decides. Final level = the higher of the rules and the LLM.
 * The LLM can raise the level, never lower what the deterministic rules found.
 */
export function decideRisk(utterance: string, analysis: RiskView | null): SafetyDecision {
  const hits = runRules(utterance);
  const ruleLevel = hits.reduce<RiskLevel>((max, h) => (h.level > max ? h.level : max), 0);
  const llmLevel = analysis ? riskFromLabel(analysis.riskSuggestion) : 0;
  const level = Math.max(ruleLevel, llmLevel) as RiskLevel;

  const reasons: string[] = [
    ...hits.map((h) => `rule L${h.level} ${h.category}: "${h.match}"${h.guard ? ` (L${h.baseLevel} lowered: ${h.guard})` : ""}`),
    ...(analysis && llmLevel > 0
      ? [`llm L${llmLevel}: ${analysis.riskSignals.map((s) => `${s.category} "${s.quote}"`).join(", ") || "no quote"}`]
      : []),
  ];
  const categories = Array.from(
    new Set<SignalCategory>([...hits.map((h) => h.category), ...(analysis?.riskSignals.map((s) => s.category) ?? [])]),
  );

  const source: SafetyDecision["source"] =
    level === 0 ? "none" : ruleLevel === level && llmLevel === level ? "both" : ruleLevel === level ? "rules" : "llm";

  return { level, ruleLevel, llmLevel, source, reasons, categories };
}

/** Where level 2 and 3 alerts go. V1: a JSONL file plus the console. */
export interface AlertSink {
  raise(alert: Alert): Promise<void>;
}

export class FileAlertSink implements AlertSink {
  constructor(private readonly file: string, private readonly echo = true) {}
  async raise(alert: Alert): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    await appendFile(this.file, JSON.stringify(alert) + "\n", "utf8");
    if (this.echo) {
      const tag = alert.priority === "emergency" ? "🚨 EMERGENCY ALERT" : "⚠️  ALERT";
      console.error(`\n${tag} [L${alert.level}] person=${alert.personId} call=${alert.callId}\n   ${alert.reasons.join("\n   ")}\n`);
    }
  }
}

export class MemoryAlertSink implements AlertSink {
  readonly alerts: Alert[] = [];
  async raise(alert: Alert): Promise<void> {
    this.alerts.push(alert);
  }
}
