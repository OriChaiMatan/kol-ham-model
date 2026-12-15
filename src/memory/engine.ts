import { randomUUID } from "node:crypto";
import type { Analysis, MemoryItem, MemoryUpdateAction, PersonRecord } from "../types.js";
import { normalizeHebrew } from "../safety/rules.js";

export const MIN_CONFIDENCE = 0.6;
export const DEFAULT_TEMP_DAYS = 7;
/** A follow-up question is asked in at most this many calls, never in two calls in a row. */
export const MAX_FOLLOW_UP_ASKS = 2;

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
  /** Follow-ups that may be asked in this call. */
  followUps: MemoryItem[];
}

/**
 * Follow-ups open for this call: from an earlier call, asked fewer than
 * MAX_FOLLOW_UP_ASKS times, not asked in the previous call, not yet asked in this one.
 */
function isOpenFollowUp(m: MemoryItem, record: PersonRecord, callId: string | undefined): boolean {
  if (!m.followUp) return false;
  if (callId === undefined) return true;
  if (m.sourceCallId === callId) return false;
  if ((m.followUpAsks ?? 0) >= MAX_FOLLOW_UP_ASKS) return false;
  const previousCall = record.calls.at(-1)?.callId;
  if (m.followUpLastCallId && (m.followUpLastCallId === callId || m.followUpLastCallId === previousCall)) return false;
  return true;
}

/** Only active, non-expired items reach the model. */
export function relevantMemory(record: PersonRecord, now: Date, callId?: string): MemoryContext {
  expireOld(record, now);
  const active = record.memories.filter((m) => m.status === "active");
  return {
    permanent: active.filter((m) => m.kind === "permanent" && m.category !== "avoid_topic"),
    temporary: active.filter((m) => m.kind === "temporary"),
    avoidTopics: active.filter((m) => m.category === "avoid_topic"),
    followUps: active.filter((m) => isOpenFollowUp(m, record, callId)),
  };
}

/** Records that a follow-up was asked in this call. */
export function markFollowUpAsked(item: MemoryItem, callId: string) {
  if (item.followUpLastCallId === callId) return;
  item.followUpAsks = (item.followUpAsks ?? 0) + 1;
  item.followUpLastCallId = callId;
}

/** Compact Hebrew text block the LLM receives. */
export function memoryBrief(ctx: MemoryContext, currentCallId: string, now: Date = new Date()): string {
  const line = (m: MemoryItem) => `- ${m.text}`;
  // Temporary items carry their age, so "today" from an earlier call is not read as today (חנה, full pilot).
  const dated = (m: MemoryItem) => {
    if (m.sourceCallId === currentCallId) return `- ${m.text} (נאמר בשיחה הזאת)`;
    const days = Math.max(0, Math.round((now.getTime() - Date.parse(m.createdAt)) / 864e5));
    // A follow-up already asked and answered is not asked again (רחל, real-model eval 13 December 2026).
    const answered = (m.followUpAsks ?? 0) > 0 && !m.followUp ? ". כבר שאלת על זה ושמעת את התשובה: אל תשאלי שוב" : "";
    return `- ${m.text} (נאמר ${days === 0 ? "היום, בשיחה קודמת" : days === 1 ? "אתמול" : `לפני ${days} ימים`}${answered})`;
  };
  const fu = ctx.followUps.filter((m) => m.sourceCallId !== currentCallId);
  const parts = [
    ctx.permanent.length ? `ידע קבוע:\n${ctx.permanent.map(line).join("\n")}` : "ידע קבוע: אין עדיין.",
    ctx.temporary.length ? `אירועים ועניינים זמניים:\n${ctx.temporary.map(dated).join("\n")}` : "",
    fu.length ? `שאלות המשך משיחות קודמות (לשאול לכל היותר אחת בכל פעם):\n${fu.map((m) => `- ${m.followUp}`).join("\n")}` : "",
    ctx.avoidTopics.length ? `נושאים שאסור להעלות:\n${ctx.avoidTopics.map(line).join("\n")}` : "",
  ];
  return parts.filter(Boolean).join("\n\n");
}

/** Active items with short refs (m1, m2...) for the model, and the map back to ids. */
export function memoryRefs(record: PersonRecord): { items: { ref: string; text: string; category: string; followUp: string | null }[]; ids: Map<string, string> } {
  const ids = new Map<string, string>();
  const items = record.memories
    .filter((m) => m.status === "active")
    .map((m, i) => {
      const ref = `m${i + 1}`;
      ids.set(ref, m.id);
      return { ref, text: m.text, category: m.category, followUp: m.followUp };
    });
  return { items, ids };
}

const SENSITIVE = [
  /\d{7,}/, // ID numbers, phone numbers, account numbers
  /סיסמ/,
  /חשבון בנק|מספר חשבון|כרטיס אשראי|תעודת זהות/,
];

function isSensitive(text: string): boolean {
  return SENSITIVE.some((p) => p.test(text));
}

export interface AppliedCandidates {
  added: MemoryItem[];
  /** Existing items replaced by a richer version of the same fact. */
  updated: MemoryItem[];
}

/**
 * Applies the LLM's memory candidates: filter, dedupe, set expiry.
 * A candidate already covered by an existing item is dropped. A candidate that
 * contains an existing item of the same category (more detail) updates it.
 */
export function applyCandidates(
  record: PersonRecord,
  candidates: Analysis["memoryCandidates"],
  callId: string,
  now: Date,
): AppliedCandidates {
  const added: MemoryItem[] = [];
  const updated: MemoryItem[] = [];
  for (const c of candidates) {
    if (c.confidence < MIN_CONFIDENCE) continue;
    const text = c.text.trim();
    if (!text || isSensitive(text)) continue;
    const nc = normalizeHebrew(text);
    const active = record.memories.filter((m) => m.status === "active");
    if (active.some((m) => normalizeHebrew(m.text).includes(nc))) continue;
    const richer = active.find(
      (m) => m.category === c.category && m.category !== "avoid_topic" && nc.includes(normalizeHebrew(m.text)),
    );
    if (richer) {
      richer.text = text;
      richer.updatedAt = now.toISOString();
      if (c.followUp?.trim()) richer.followUp = c.followUp.trim();
      updated.push(richer);
      continue;
    }
    const days = c.kind === "temporary" ? (c.daysValid ?? DEFAULT_TEMP_DAYS) : null;
    const item: MemoryItem = {
      id: randomUUID(),
      kind: c.kind,
      category: c.category,
      text,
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
  return { added, updated };
}

export interface AppliedUpdate {
  item: MemoryItem;
  action: MemoryUpdateAction;
}

/**
 * Applies the analysis' changes to existing items (by ref). Topics the person
 * does not want to discuss are never changed here: only an operator lifts them.
 */
export function applyUpdates(
  record: PersonRecord,
  updates: Analysis["memoryUpdates"],
  ids: Map<string, string>,
  now: Date,
): AppliedUpdate[] {
  const applied: AppliedUpdate[] = [];
  for (const u of updates) {
    const id = ids.get(u.ref);
    const item = id ? record.memories.find((m) => m.id === id && m.status === "active") : undefined;
    if (!item || item.category === "avoid_topic") continue;
    if (u.action === "update") {
      const text = u.text?.trim();
      if (!text || isSensitive(text) || text === item.text) continue;
      item.text = text;
    } else if (u.action === "retire") {
      item.status = "retired";
    } else {
      if (!item.followUp) continue;
      item.followUp = null;
    }
    item.updatedAt = now.toISOString();
    applied.push({ item, action: u.action });
  }
  return applied;
}

// ---------- Forget ----------

const FORGET_STOPWORDS = new Set([
  "אמרתי", "סיפרתי", "דיברתי", "הזכרתי", "דבר", "הדבר", "הזה", "הזאת", "זאת", "זה", "זו", "מה", "את", "על", "כל",
  "שלי", "שלו", "שלה", "שלנו", "שלהם", "לי", "לו", "לה", "היה", "הייתה", "הייתי", "בקשר", "לגבי", "בעצם", "קודם",
  "עכשיו", "בבקשה", "תשכחי", "תשכח", "תמחקי", "תמחק", "לזכור", "תזכרי", "תזכור", "אותו", "אותה", "אותם",
]);
/** Strips common one-letter Hebrew prefixes (ה, ו, ש, ב, ל, מ, כ) so "העגבניות" matches "עגבניות". */
const stem = (w: string) => w.replace(/^[והשבלמכ]{1,2}(?=\S{3,})/, "");

/** Content words of a forget request: stemmed, no stopwords, 3+ letters. */
export function forgetWords(what: string): string[] {
  return normalizeHebrew(what)
    .split(" ")
    .map(stem)
    .filter((w) => w.length >= 3 && !FORGET_STOPWORDS.has(w));
}

/** Rules fallback: one content word must match; with two or more, at least two must. */
function ruleMatch(text: string, words: string[]): boolean {
  if (!words.length) return false;
  const t = normalizeHebrew(text);
  const overlap = words.filter((w) => t.includes(w)).length;
  return overlap >= Math.min(2, words.length);
}

/**
 * "Don't remember that": marks matching items deleted. Returns the deleted items.
 * `chosenIds` is the model's pick from the active items (preferred); without it, the rules decide.
 * Never deletes everything on an empty request, and never deletes a topic the person
 * asked not to discuss (deleting it would let the agent raise that topic again).
 */
export function forget(record: PersonRecord, what: string, chosenIds?: string[] | null): MemoryItem[] {
  if (!normalizeHebrew(what)) return [];
  const words = forgetWords(what);
  const deleted: MemoryItem[] = [];
  for (const m of record.memories) {
    if (m.status !== "active" || m.category === "avoid_topic") continue;
    const match = chosenIds ? chosenIds.includes(m.id) : ruleMatch(m.text, words);
    if (match) {
      m.status = "deleted";
      deleted.push(m);
    }
  }
  return deleted;
}
