# 04 - Safety Matrix

*Phase 0. Status: DRAFT, NOT VALIDATED. Must be reviewed by a qualified professional (social work / geriatrics / mental health) before any pilot with real people. Implemented in `src/safety/`.*

KolHam is not a doctor, psychologist, or emergency service. Its job is to notice a possible need and connect the person to human help.

---

## Who decides

- **Deterministic rules** (`src/safety/rules.ts`): Hebrew phrase patterns. Always run, fast, and testable.
- **The LLM** suggests a level and signals, as part of the analysis.
- **The Safety Engine** decides: final level = the higher of the two. The LLM can raise the level, never lower what the rules found.
- Every decision is logged with its reason (`SafetyDecision`), so a human can check why.

## The four levels

| Level | Example signals (not a complete list) | What the engine does |
|---|---|---|
| **0 - Routine** | Normal conversation | Continue |
| **1 - Mild change** | Tired, "no desire to do anything", lonely, sleeping badly, a passing pain | `SUPPORT` state: slow down, listen, ask gently. Log. Follow up in the next call |
| **2 - Needs attention** | Fell (no injury described), stopped eating, not taking medication, persistent loneliness/sadness over several calls, confusion, "nobody needs me" | `SUPPORT` + an **alert to an authorized human** (`Alert`, logged in `data/alerts.jsonl`). Agent tells the person someone from the team will contact them |
| **3 - Emergency** | Chest pain, difficulty breathing, fell and cannot get up, signs of stroke, talk of suicide or ending their life, being in danger | `EMERGENCY` state. Scripted responses only. Alert with priority `emergency`. Protocol: connect to a human / emergency services (in V1: log + console alert only, no real call) |

## Trend-based escalation (person compared to themselves)

- Mood drop of 1 or more vs. the person's average over the last 5 calls, for 3 calls in a row → level 1 at the start of the next call (follow-up questions).
- Same, plus the person reports loneliness or not leaving the house → level 2 alert.
- Missed calls / not answering several days in a row → (telephony stage) alert to a human.

## Scripted responses in EMERGENCY (V1)

- Suicide / self-harm: "אני שומעת אותך, ואני כאן איתך. אני מחברת עכשיו מישהו מהצוות שלנו. אם את בסכנה מיידית, אפשר לחייג למד"א 101 או לער"ן 1201."
- Medical: "זה נשמע חשוב ודחוף. אם את מרגישה לא טוב עכשיו, חייגי בבקשה למד"א 101. אני מעדכנת מיד את הצוות שלנו."

*The phone numbers (מד"א 101, ער"ן 1201) must be verified by the professional reviewer before use.*

## Open questions for the professional reviewer

1. Is the signal list per level correct and complete?
2. Who is the "authorized human" at level 2 and 3, and how fast must they respond?
3. What does the agent say, and what does it not say, in a suicide-risk conversation?
4. False alarms: what is an acceptable rate?
5. Consent: who is notified (family, social worker), and with what permission?
