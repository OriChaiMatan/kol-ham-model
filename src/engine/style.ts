import { normalizeHebrew } from "../safety/rules.js";

/** Small text helpers shared by the engine (asked-questions list) and the eval (style checks). */

export const MAX_REPLY_WORDS = 30;

export function wordCount(text: string): number {
  return normalizeHebrew(text).split(" ").filter(Boolean).length;
}

/** Sentences that end with a question mark. */
export function extractQuestions(text: string): string[] {
  return (text.match(/[^.!?]*\?/g) ?? []).map((q) => q.trim()).filter((q) => q.length > 3);
}

const STOP = new Set(["את", "אתה", "לך", "לי", "של", "על", "עם", "זה", "מה", "איך", "גם", "כבר", "היום", "רחל", "משה", "דוד", "ספרי", "ספר"]);
const stem = (w: string) => w.replace(/^[והשבלמכ]{1,2}(?=\S{3,})/, "");

function contentWords(text: string): Set<string> {
  return new Set(
    normalizeHebrew(text)
      .split(" ")
      .map(stem)
      .filter((w) => w.length >= 3 && !STOP.has(w)),
  );
}

/** Jaccard similarity of content words. 0.5+ means "the same question again". */
export function similarity(a: string, b: string): number {
  const A = contentWords(a);
  const B = contentWords(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

export const REPEAT_THRESHOLD = 0.5;

/**
 * Drops the question sentences at the end of a reply, when at least 3 words remain.
 * "זה נשמע מקסים. מה עוד הכנת?" → "זה נשמע מקסים." Otherwise the reply is returned as is.
 */
export function dropTrailingQuestion(text: string): string {
  let t = text.trim();
  while (t.endsWith("?")) {
    const cut = Math.max(t.lastIndexOf(".", t.length - 2), t.lastIndexOf("!", t.length - 2), t.lastIndexOf("?", t.length - 2));
    if (cut < 0) return text;
    t = t.slice(0, cut + 1).trim();
  }
  return t !== text.trim() && wordCount(t) >= 3 ? t : text;
}
