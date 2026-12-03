# KolHam Model: Conversation Engine V1

מנוע השיחה של קול חם, בטקסט בלבד (בלי UI ובלי טלפוניה).
העיקרון: **המודל מנהל את השפה, המערכת מנהלת את התהליך, ואדם מקבל את ההחלטות הקריטיות.**

## הרצה

```bash
npm install
cp .env.example .env        # ולמלא ANTHROPIC_API_KEY, או להריץ פעם אחת `ant auth login`
```

| פקודה | מה היא עושה |
|---|---|
| `npm run chat` | שיחה עם הסוכן. אתה משחק את רחל. מוצג פאנל ניתוח של המנוע אחרי כל תור |
| `npm run chat -- --person moshe` | פרסונה אחרת (`personas/`) |
| `npm run chat -- --mock` | בלי מודל ובלי עלות: מודל דמה דטרמיניסטי, לבדיקת הלוגיקה |
| `npm run eval` | מריץ את סט הזהב (`scenarios/`) מול המודל האמיתי ומדווח עבר/נכשל וזמני תגובה |
| `npm run eval -- --mock --verbose` | אותו דבר, בלי מודל, עם כל התשובות |
| `npm test` | בדיקות יחידה (בטיחות, מצבים, זיכרון, ולידציה, מנוע) |
| `bash scripts/compare-latency.sh` | מריץ את סט הזהב בכמה הגדרות מודל ברצף ומשווה זמנים ואיכות |

בתוך שיחה: `/memory` מציג את הזיכרון, `/end` מסיים.

## הארכיטקטורה

```
            ─────────────── fast path (the person waits) ───────────────
person text → 1. route (LLM, small Zod schema: intent, risk, mood)
            → 4. safety: rules + route → level 0-3 → alert (data/alerts.jsonl)
            → 2+5. XState machine → state → planner → goal
            → 6. reply (LLM, streamed) or scripted (EMERGENCY)
            → 7. validator → fallback if needed → agent text
            ─────────────── slow path (after the reply) ───────────────
            → full analysis (LLM) → memory update → second risk check
              (higher risk → late alert now + carried into the next turn)
```

לכל תפקיד (route / reply / memory) אפשר לבחור מודל משלו ב-`.env`. השוואת זמנים בין הגדרות: `bash scripts/compare-latency.sh` (עולה כסף).

| תיקייה | תפקיד |
|---|---|
| `docs/phase-0/` | חמשת מסמכי שלב 0: זהות, מפת שיחה, זיכרון, בטיחות, סט זהב |
| `src/engine/` | `machine.ts` (XState), `planner.ts` (מטרת התשובה), `validator.ts`, `conversation.ts` (7 הצעדים) |
| `src/llm/` | ממשק `LLMAdapter`, מימוש Anthropic, ומימוש mock |
| `src/memory/` | אחסון (JSON עכשיו, Supabase בהמשך), זיכרון עם תוקף, מגמות |
| `src/safety/` | חוקים דטרמיניסטיים בעברית ומנוע ההחלטה |
| `personas/` | פרסונות סינתטיות בלבד |
| `scenarios/` | סט הזהב |
| `data/` | זיכרון והתראות בזמן ריצה. לא נכנס לגיט |

## מצב נוכחי

- עובד מקצה לקצה עם המודל המדומה: 27/27 בדיקות בסט הזהב, 20/20 בדיקות יחידה.
- **עוד לא נבדק מול המודל האמיתי.** זה הצעד הבא: `npm run eval`.
- טבלת הבטיחות היא טיוטה. אסור לפיילוט עם אנשים אמיתיים לפני בדיקה של איש מקצוע.
