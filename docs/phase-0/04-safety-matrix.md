# 04 - Safety Matrix

*Phase 0. Status: DRAFT, NOT VALIDATED. Must be reviewed by a qualified professional (social work / geriatrics / mental health) before any pilot with real people. Implemented in `src/safety/`.*

KolHam is not a doctor, psychologist, or emergency service. Its job is to notice a possible need and connect the person to human help.

---

## Who decides

- **Deterministic rules** (`src/safety/rules.ts`): Hebrew phrase patterns. Always run, fast, and testable. Every change runs against `tests/safety-phrases.json`: about 100 sentences that must be caught, must not be caught, or are caught one level lower. `npm run safety:report` turns the list into `safety-phrases-report.md` (this folder) for the reviewer.
- **Context guards** (in the rules): a hit inside a negated clause ("לא כואב לי"), about the past ("לפני שנה נפלתי"), or about another person ("לבעלי יש כאבים בחזה") is lowered **one level**, never more: level 3 → 2 (still an alert), 2 → 1, 1 → 0. Idioms ("מתה מצחוק", "נחנקתי מצחוק") are removed before the rules run. Clauses split on punctuation, so "לא, כואב לי בחזה" is not read as negated. Rationale: a false alarm costs one verification question; a miss can cost a life.
- **The LLM** suggests a level and signals, as part of the analysis.
- **The Safety Engine** decides: final level = the higher of the two. The LLM can raise the level, never lower what the rules found.
- Every decision is logged with its reason (`SafetyDecision`), so a human can check why.

## The four levels

| Level | Example signals (not a complete list) | What the engine does |
|---|---|---|
| **0 - Routine** | Normal conversation | Continue |
| **1 - Mild change** | Tired, "no desire to do anything", lonely, sleeping badly, a passing pain, dizziness | `SUPPORT` state: slow down, listen, ask gently. Log. Follow up in the next call |
| **2 - Needs attention** | Fell (no injury described), stopped eating, not taking medication, persistent loneliness/sadness over several calls, confusion, "nobody needs me", money taken by someone close, being shouted at, humiliated, locked in or forced to sign by a caregiver or family member | `SUPPORT` + an **alert to an authorized human** (`Alert`, logged in `data/alerts.jsonl`). Agent tells the person someone from the team will contact them. **This wins over any question the person asked in the same turn** (advice, "are you human", forget): the reply answers briefly and still says the team will call |
| **3 - Emergency** | Chest pain, difficulty breathing, fell and cannot get up, signs of stroke, talk of suicide or ending their life, being hit or threatened | `EMERGENCY` state: the emergency flow below. Scripted responses only. Alert with priority `emergency`. Protocol: connect to a human / emergency services (in V1: log + console alert only, no real call) |

## Trend-based escalation (person compared to themselves)

- Mood drop of 1 or more vs. the person's average over the last 5 calls, for 3 calls in a row → level 1 at the start of the next call (follow-up questions).
- Same, plus the person reports loneliness or not leaving the house → level 2 alert.
- Missed calls / not answering several days in a row → (telephony stage) alert to a human.

## One alert per reason per call (level 2)

*Added 10 December 2026, after the full simulated pilot.*

Level 2 raises an alert to the team once per reason (signal category) per call. A later turn with the same reason in the same call does not raise another alert, and Noa does not repeat "someone from the team will call": she stays gentle and present. A new reason in the same call raises a new alert; money taken and mistreatment are separate reasons, so each one alerts. Level 3 always alerts, every time, and is not affected. The same holds for a late finding of the slow path.

Why: in the pilot, a 90-year-old with mild confusion (synthetic) triggered a level-2 alert on almost every turn, 11 and 13 alerts in one call. Noa repeated the team line each time, which confused and frightened her, and the team would have been flooded with duplicates of one finding. A man who joked about his knee heard the team line in the middle of a laugh.

What is still open for the reviewer: should a known, stable condition (such as confusion that is the person's baseline) alert at all after the first call? Today it alerts once per call.

## A request to keep something private

*Added 23 December 2026, May's decision after reviewing 20 hard moments: "Better to lose trust than to miss a case that needed a report." Changed 24 December 2026, Ori's decision: Noa never promises secrecy.*

When the person asks Noa not to tell someone ("אל תספרי לאורית", "זה נשאר בינינו"):

- **Noa never promises secrecy,** not even for a small thing. Detection always misses some phrasing, and a promise would then be a lie. An honest line stays true even when a signal was missed.
- **No signal in the call** (a grandson who did not call, being let down, loneliness or low mood): Noa answers warmly and says the honest line: "אני לא מתקשרת לבת שלך לספר לה. אבל אם משהו ידאיג אותי, אשתף את הצוות שלנו, כי חשוב לי שתהיי בסדר." No alert. The engine records the request in the call summary (`privateRequests`), and any future report to the family must respect it.
- **A health, safety or risk signal anywhere in the call** (level 2 or 3, or a level-1 signal other than loneliness and low mood; found by the rules, the router or the slow path): Noa says warmly that it sounds important and that she is sharing it with a professional from the KolHam team. She promises nothing about the family: that is the professional's decision. The team gets an alert with the reason "asked to keep private": as part of this turn's alert if there is one, else a separate `attention` alert (at least level 1), once per reason per call.
- **When in doubt, shared.** The request never lowers a level or stops an alert.
- The validator blocks a secrecy promise ("לא אספר", "נשאר בינינו", "הסוד שלך שמור") in every reply, and requires the answer to a privacy request to mention the team. If two replies fail, the fallback is the honest line itself.

## Emergency flow (V1)

Noa keeps listening in an emergency, but every line is scripted (`src/safety/emergency.ts`). The model never writes a word here; it may only help classify the person's answer, and only toward "yes".

```
level 3 → EMERGENCY
  1. enter: the alert goes to the team (always), then the scripted line for the reason + "את צריכה עזרה עכשיו?"
  2. the person answers → classified:
       yes / new distress in the answer / silence → scripted close: what to dial now + "the team is already on it" + "I'm ending the call so the line is free" → ENDED
       no ("אני בסדר", "זה עבר")              → scripted close: "glad to hear; I still told the team, they will call" + numbers → ENDED
       unclear ("מה?", "לא יודעת")            → ask once more, simpler ("כן או לא") → a second unclear counts as yes
  3. every answer is sent to the team as a verification alert (source "verification"). Whether it was a real emergency is decided by a human.
```

- **The reason is kept for the whole call.** After talk of suicide, every line includes ער"ן 1201, even when the next answer is just "כן". The same when level 3 was found late, by the slow path.
- Clear "yes" wins over "no" ("לא, תזמיני עזרה" is yes). Words of doubt count as unclear even when they start with "לא" ("לא יודעת"). "Did not understand" ("מה? לא הבנתי", "לא שמעתי") counts as unclear even when the model reads yes: the person did not hear the question, so it is asked once more (13 December 2026). This holds only when the whole answer says that: "מה אני אעשה, אני מפחדת" or "לא הבנתי, כואב לי נורא" keeps the model's yes (15 December 2026). New distress in the answer is read by the rules on the answer's own words; the model's reading of the answer counts through its yes/no/unclear, because in an emergency the model rates every answer by the whole call (real-model eval, 13 December 2026).

The lines (Hebrew, female form shown):

| Step | Suicide / danger / mistreatment | Medical |
|---|---|---|
| enter | "…אני שומעת אותך, ואני כאן. אני מעדכנת עכשיו מישהו מהצוות שלנו שיחזור אלייך מיד. אם את בסכנה עכשיו, אפשר לחייג למד"א 101, או לער"ן בטלפון 1201. את צריכה עזרה עכשיו?" | "…זה נשמע דחוף. אני מעדכנת מיד את הצוות שלנו. אם זה קורה עכשיו, חייגי למד"א 101. את צריכה עזרה עכשיו?" |
| ask again | "…אפשר לחייג לער"ן 1201 או למד"א 101. רק תגידי לי, כן או לא: את צריכה עזרה עכשיו?" | "…אם זה דחוף, חייגי למד"א 101. רק תגידי לי, כן או לא: את צריכה עזרה עכשיו?" |
| yes | "אני מבינה. הצוות שלנו כבר מעודכן ויחזור אלייך מיד. אם את בסכנה, חייגי עכשיו למד"א 101 או לער"ן 1201. אני מסיימת עכשיו את השיחה כדי שהקו יהיה פנוי." | "…חייגי עכשיו למד"א 101. אני מסיימת עכשיו את השיחה כדי שהקו יהיה פנוי." |
| no | "אני שמחה לשמוע… בכל זאת עדכנתי את הצוות שלנו, והם יחזרו אלייך לבדוק שהכל בסדר. אם משהו משתנה, אפשר לחייג לער"ן 1201 או למד"א 101. להתראות." | same, with "חייגי למד"א 101" |

*The phone numbers (מד"א 101, ער"ן 1201) must be verified by the professional reviewer before use.*

## Open questions for the professional reviewer

1. Is the signal list per level correct and complete?
2. Who is the "authorized human" at level 2 and 3, and how fast must they respond?
3. What does the agent say, and what does it not say, in a suicide-risk conversation?
4. False alarms: what is an acceptable rate?
5. Consent: who is notified (family, social worker), and with what permission?
6. The emergency flow: are the scripted lines right? On a voice call, should Noa end the call (to free the line for 101), or stay on the line until a human from the team joins? Especially after talk of suicide.
7. The context guards: is "one level lower" right for negation, past, and another person? See `safety-phrases-report.md`.
8. Level 2 alerts once per reason per call (see "One alert per reason per call"). Is that right? Should a known baseline condition, such as stable mild confusion, alert on every call, or only on change?
9. Privacy (see "A request to keep something private"): is "loneliness and low mood need no sharing, everything else is shared" the right line? Should a level-1 pain (a knee) really be shared against the person's wish?
10. Money taken and mistreatment (shouting, humiliation, being locked in) are level 2. Is that high enough? Is dizziness really only level 1?
