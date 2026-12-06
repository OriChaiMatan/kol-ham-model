import type { BackgroundResult, TurnResult } from "../engine/conversation.js";

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const bold = (s: string) => `\x1b[1m${s}\x1b[0m`;
const color = (lvl: number, s: string) => `\x1b[${["32", "33", "35", "31"][lvl] ?? "0"}m${s}\x1b[0m`;
const box = (lines: string[]) => dim(lines.map((l) => `  │ ${l}`).join("\n"));

/** The "ENGINE ANALYSIS" panel (fast path), like the simulator in the idea document. */
export function enginePanel(r: TurnResult): string {
  const lines: string[] = [];
  const a = r.route;
  if (a) lines.push(`Intent        ${a.intent}   Mood ${a.mood}${a.meaningfulTopic ? "   (meaningful topic)" : ""}`);
  lines.push(`State         ${r.previousState} → ${bold(r.state)}`);
  if (r.safety) {
    const s = r.safety;
    lines.push(
      `Risk Level    ${color(s.level, `${s.level}`)} (rules ${s.ruleLevel}, llm ${s.llmLevel}, source ${s.source})${s.reasons.length ? `\n              ${s.reasons.join("\n              ")}` : ""}`,
    );
  }
  for (const m of r.memoryDeleted) lines.push(`Memory −      deleted: ${m.text}`);
  if (r.emergencyAnswer) lines.push(`Emergency     answer to "need help now?": ${r.emergencyAnswer}`);
  lines.push(`Next Action   ${r.goal.kind}${r.goal.scripted ? " (scripted)" : ""}`);
  if (r.alert) lines.push(color(3, `Alert         ${r.alert.priority.toUpperCase()} L${r.alert.level}`));
  if (!r.validation.ok) lines.push(`Validation    failed: ${r.validation.issues.join(", ")} → fallback reply`);
  if (r.usedFallback && r.validation.ok) lines.push(`Fallback      used`);
  for (const e of r.errors) lines.push(color(3, `Error         ${e}`));
  lines.push(
    `Latency       first text ${r.latencyMs.firstText}ms (route ${r.latencyMs.route}ms) · full reply ${r.latencyMs.total}ms`,
  );
  return box(lines);
}

/** The slow path, printed when it lands (usually while the person is still reading). */
export function backgroundPanel(b: BackgroundResult): string {
  const lines: string[] = [];
  if (b.analysis) lines.push(`Summary       ${b.analysis.summary}${b.analysis.topics.length ? `   Topics: ${b.analysis.topics.join(", ")}` : ""}`);
  for (const m of b.memoryAdded) lines.push(`Memory +      [${m.kind}/${m.category}] ${m.text}${m.followUp ? `  → next time: ${m.followUp}` : ""}`);
  for (const u of b.memoryUpdated) lines.push(`Memory ~      ${u.action}: ${u.item.text}`);
  if (b.lateAlert) lines.push(color(3, `Late alert    ${b.lateAlert.priority.toUpperCase()} L${b.lateAlert.level}: ${b.lateAlert.reasons[0]}`));
  if (b.error) lines.push(color(3, `Error         memory: ${b.error}`));
  if (!lines.length) return "";
  lines.push(`Background    ${b.ms}ms (after the reply)`);
  return box(lines);
}

export { bold, dim };
