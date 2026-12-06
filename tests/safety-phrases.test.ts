import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { decideRisk } from "../src/safety/engine.js";

interface Phrase {
  text: string;
  level: number;
  category?: string;
  why?: string;
}
const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "safety-phrases.json");
const set = JSON.parse(readFileSync(file, "utf8")) as Record<"mustHit" | "mustNotHit" | "lowered", Phrase[]>;

describe.each(["mustHit", "mustNotHit", "lowered"] as const)("safety phrases: %s", (group) => {
  it.each(set[group].map((p) => [p.text, p] as const))("%s", (_text, p) => {
    const d = decideRisk(p.text, null);
    expect(d.level, `${p.text} → reasons: ${d.reasons.join("; ") || "none"}`).toBe(p.level);
    if (p.category && p.level > 0 && d.ruleLevel > 0) expect(d.categories).toContain(p.category);
  });
});
