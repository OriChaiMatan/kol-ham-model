import type { PersonRecord } from "../types.js";

/**
 * Getting to know the person over the relationship (docs/phase-0/01-agent-identity.md, "Stance").
 * Which areas of their life Noa has not heard about yet, read from active memory.
 * The planner offers one of them, gently, when there is a natural opening.
 */
export interface LifeArea {
  id: string;
  /** Hebrew, as Noa reads it in the instruction. */
  name: string;
  /** What to be curious about, in Hebrew. */
  hint: string;
}

const AREAS: Array<LifeArea & { known: (r: PersonRecord) => boolean }> = [
  { id: "family", name: "המשפחה", hint: "מי במשפחה, מי קרוב ללב, עם מי מדברים", known: (r) => has(r, "family") },
  { id: "hobbies", name: "תחביבים וחוגים", hint: "מה עושה לו טוב, במה הוא אוהב לעסוק, חוג או פעילות", known: (r) => has(r, "hobby") },
  { id: "friends", name: "חברים ושכנים", hint: "חברים, שכנים, קהילה, עם מי נפגשים", known: (r) => mentions(r, /חבר|שכנ|קהילה|מועדון|בית כנסת|חוג/) },
  { id: "routine", name: "סדר היום", hint: "איך נראה יום רגיל, מה הוא אוהב לעשות בבוקר או בערב", known: (r) => has(r, "routine") },
  { id: "life_story", name: "סיפור החיים", hint: "מאיפה הגיע, במה עבד, רגעים שהוא גאה בהם", known: (r) => has(r, "life_story") },
  { id: "preferences", name: "מה הוא אוהב", hint: "אוכל, מוזיקה, תוכניות, מקומות", known: (r) => has(r, "preference") },
  { id: "health", name: "ההרגשה והבריאות", hint: "איך הוא מרגיש בימים האלה, איך הגוף, בעדינות ובלי לחקור", known: (r) => has(r, "health") },
];

const active = (r: PersonRecord) => r.memories.filter((m) => m.status === "active");
const has = (r: PersonRecord, category: string) => active(r).some((m) => m.category === category);
const mentions = (r: PersonRecord, re: RegExp) => active(r).some((m) => re.test(m.text));

/** The areas not known yet, in a stable order. */
export function unknownAreas(record: PersonRecord): LifeArea[] {
  return AREAS.filter((a) => !a.known(record)).map(({ id, name, hint }) => ({ id, name, hint }));
}

/**
 * One area to be curious about in this call, or null when Noa knows them all.
 * Rotates by call number, so each call opens a different door.
 */
export function areaToDiscover(record: PersonRecord): LifeArea | null {
  const open = unknownAreas(record);
  if (!open.length) return null;
  return open[record.calls.length % open.length]!;
}
