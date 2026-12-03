import type { CallSummary, RiskLevel } from "../types.js";

export interface Trend {
  level: RiskLevel;
  reason: string | null;
  baselineMood: number | null;
  recentMood: number | null;
}

/**
 * Compares the person to themselves (docs/phase-0/04-safety-matrix.md):
 * mood 1+ below their own baseline for the last 3 calls → level 1.
 * Same, and the last calls also carried risk 1+ (loneliness, low mood) → level 2.
 */
export function computeTrend(calls: CallSummary[]): Trend {
  if (calls.length < 4) return { level: 0, reason: null, baselineMood: null, recentMood: null };
  const recent = calls.slice(-3);
  const baselineCalls = calls.slice(-8, -3);
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const baselineMood = avg(baselineCalls.map((c) => c.avgMood));
  const recentMood = avg(recent.map((c) => c.avgMood));
  const allBelow = recent.every((c) => c.avgMood <= baselineMood - 1);
  if (!allBelow) return { level: 0, reason: null, baselineMood, recentMood };
  const recentRisk = recent.every((c) => c.maxRisk >= 1);
  const reason = `mood ${recentMood.toFixed(1)} vs own baseline ${baselineMood.toFixed(1)} for 3 calls${recentRisk ? ", with risk signals" : ""}`;
  return { level: recentRisk ? 2 : 1, reason, baselineMood, recentMood };
}
