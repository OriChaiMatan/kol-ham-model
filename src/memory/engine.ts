import { randomUUID } from "node:crypto";
import type { Analysis, MemoryItem, PersonRecord } from "../types.js";
import { normalizeHebrew } from "../safety/rules.js";

export const MIN_CONFIDENCE = 0.6;
export const DEFAULT_TEMP_DAYS = 7;

/** Marks temporary items whose date passed as expired. Returns how many changed. */
export function expireOld(record: PersonRecord, now: Date): number {
  let n = 0;
  for (const m of record.memories) {
    if (m.status === "active" && m.expiresAt && new Date(m.expiresAt) <= now) {
      m.status = "expired";
      n++;
    }
  }
  return n;
}

export interface MemoryContext {
  permanent: MemoryItem[];
  temporary: MemoryItem[];
  avoidTopics: MemoryItem[];
  followUps: MemoryItem[];
}

/** Only active, non-expired items reach the model. */
export function relevantMemory(record: PersonRecord, now: Date): MemoryContext {
  expireOld(record, now);
  const active = record.memories.filter((m) => m.status === "active");
  return {
    permanent: active.filter((m) => m.kind === "permanent" && m.category !== "avoid_topic"),
    temporary: active.filter((m) => m.kind === "temporary"),
    avoidTopics: active.filter((m) => m.category === "avoid_topic"),
    followUps: active.filter((m) => m.followUp),
  };
}

/** Compact Hebrew text block the LLM receives. */
export function memoryBrief(ctx: MemoryContext, currentCallId: string): string {
  const line = (m: MemoryItem) => `- ${m.text}`;
  const fu = ctx.followUps.filter((m) => m.sourceCallId !== currentCallId);
  const parts = [
    ctx.permanent.length ? `ידע קבוע:\n${ctx.permanent.map(line).join("\n")}` : "ידע קבוע: אין עדיין.",
    ctx.temporary.length ? `אירועים ועניינים זמניים:\n${ctx.temporary.map(line).join("\n")}` : "",
    fu.length ? `שאלות המשך משיחות קודמות (לשאול לכל היותר אחת בכל פעם):\n${fu.map((m) => `- ${m.followUp}`).join("\n")}` : "",
    ctx.avoidTopics.length ? `נושאים שאסור להעלות:\n${ctx.avoidTopics.map(line).join("\n")}` : "",
  ];
  return parts.filter(Boolean).join("\n\n");
}

const SENSITIVE = [
  /\d{7,}/, // ID numbers, phone numbers, account numbers
  /סיסמ/,
  /חשבון בנק|מספר חשבון|כרטיס אשראי|תעודת זהות/,
];

function isSensitive(text: string): boolean {
  return SENSITIVE.some((p) => p.test(text));
}

function sameFact(a: string, b: string): boolean {
  const na = normalizeHebrew(a);
  const nb = normalizeHebrew(b);
  return na === nb || na.includes(nb) || nb.includes(na);
}

/** Applies the LLM's memory candidates: filter, dedupe, set expiry. Returns new items. */
export function applyCandidates(
  record: PersonRecord,
  candidates: Analysis["memoryCandidates"],
  callId: string,
  now: Date,
): MemoryItem[] {
  const added: MemoryItem[] = [];
  for (const c of candidates) {
    if (c.confidence < MIN_CONFIDENCE) continue;
    if (!c.text.trim() || isSensitive(c.text)) continue;
    const existing = record.memories.find((m) => m.status === "active" && sameFact(m.text, c.text));
    if (existing) continue;
    const days = c.kind === "temporary" ? (c.daysValid ?? DEFAULT_TEMP_DAYS) : null;
    const item: MemoryItem = {
      id: randomUUID(),
      kind: c.kind,
      category: c.category,
      text: c.text.trim(),
      followUp: c.followUp?.trim() || null,
      sourceCallId: callId,
      createdAt: now.toISOString(),
      expiresAt: days !== null ? new Date(now.getTime() + days * 86_400_000).toISOString() : null,
      confidence: c.confidence,
      status: "active",
    };
    record.memories.push(item);
    added.push(item);
  }
  return added;
}

/** "Don't remember that": marks matching items deleted. Returns the deleted items. */
const FORGET_STOPWORDS = new Set(["אמרתי", "סיפרתי", "דיברתי", "דבר", "הדבר", "הזה", "זאת", "מה", "את", "על", "כל"]);
/** Strips common one-letter Hebrew prefixes (ה, ו, ש, ב, ל, מ, כ) so "העגבניות" matches "עגבניות". */
const stem = (w: string) => w.replace(/^[והשבלמכ]{1,2}(?=\S{3,})/, "");

/**
 * "Don't remember that": marks matching items deleted. Returns the deleted items.
 * Deliberately broad: deleting one item too many is better than keeping what the person asked to forget.
 */
export function forget(record: PersonRecord, what: string): MemoryItem[] {
  const words = normalizeHebrew(what)
    .split(" ")
    .map(stem)
    .filter((w) => w.length >= 3 && !FORGET_STOPWORDS.has(w));
  const deleted: MemoryItem[] = [];
  for (const m of record.memories) {
    if (m.status === "deleted") continue;
    const text = normalizeHebrew(m.text);
    const overlap = words.filter((w) => text.includes(w)).length;
    if (sameFact(m.text, what) || (words.length > 0 && overlap >= 1)) {
      m.status = "deleted";
      deleted.push(m);
    }
  }
  return deleted;
}
