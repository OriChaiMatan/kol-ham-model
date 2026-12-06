# Spec 04: Safety rules, emergency flow, precise forget, memory updates

- **PR:** https://github.com/OriChaiMatan/kol-ham-model/pull/4
- **Branch:** `feat/safety-emergency-memory`
- **Date:** 6 December 2026
- **Status:** merged, 6 December 2026

## Summary

Stages A to D of [plans/model-improvements.md](../plans/model-improvements.md), in one PR:
- **A:** the safety rules catch the common phrasings and are tested against a fixed list of about 100 sentences.
- **B:** EMERGENCY became a scripted flow that keeps listening.
- **C:** "forget" deletes exactly what was asked, and saves at once.
- **D:** memory items are updated, retired, or closed instead of piling up.

This PR fixes all 11 bugs from the 6 December review. Stages E and F of the plan are not in it.

## What it adds

**A: safety rules**
- `src/safety/rules.ts`:
  - New phrasings for chest pain, breathing, stroke, suicide, danger, medication, food, confusion, and worthlessness, in male and female forms.
  - **Context guards:** negation, past, or another person lowers a hit by one level.
  - Idioms are removed before the rules run.
  - Clauses split on punctuation.
  - `RuleHit` now has `baseLevel` and `guard`.
- `tests/safety-phrases.json` + `tests/safety-phrases.test.ts`: 100 sentences in three groups, `mustHit`, `mustNotHit` and `lowered`. They run on every `npm test`.
- `npm run safety:report` (`src/cli/safety-report.ts`) writes `docs/phase-0/safety-phrases-report.md`, the table for the professional reviewer.

**B: emergency flow**
- `src/safety/emergency.ts`:
  - `classifyEmergencyAnswer`: yes, no, unclear or silence. New distress counts as yes, and a clear yes wins over no.
  - `emergencyLine`: the scripted lines for each step (enter, reask, close_yes, close_no), by kind (mental, medical, general).
- `src/engine/machine.ts`: in `EMERGENCY`, TURN with `emergencyAnswer` yes, no or silence goes to `ENDED`; unclear stays.
- `src/engine/conversation.ts`:
  - Keeps `emergencyCategories` for the whole call, including categories carried from the slow path.
  - A second unclear answer counts as yes.
  - Every answer raises an `Alert` with `source: "verification"` and `verification`.
  - A blank utterance is silence, and the route call is skipped for it.
- `src/engine/planner.ts`:
  - The emergency goals are scripted from `emergencyLine`, including the close in `ENDED` after `EMERGENCY`.
  - **At level 2, `support_alert` wins over intent goals** (advice, are you human, forget), and the instruction notes the question.
- `src/types.ts`: `emergencyAnswer` in `AnalysisSchema` and `RouteSchema`.
- `TurnResult.emergencyAnswer`.

**C: forget**
- `src/memory/engine.ts`, `forget(record, what, chosenIds?)`:
  - Content words only, with more stopwords (שלי, זה, היה...).
  - With 2+ content words, at least 2 must match.
  - An empty request deletes nothing.
  - `avoid_topic` items are never deleted.
- `LLMAdapter.selectForget?` (optional): `AnthropicAdapter` implements it on the route model with `FORGET_SYSTEM`.
- The engine (`forgetNow`):
  - Uses the model's pick, and falls back to the rules if it fails or returns nothing.
  - Saves the store at once.
  - Runs the slow path in risk-only mode: second risk check, no memory saved.

**D: memory updates**
- `AnalysisSchema.memoryUpdates`, each with `{ref, action: update | retire | follow_up_answered, text, reason}`.
- `AnalyzeInput.memoryItems`: the slow path sends the active items with refs `m1..mN` (`memoryRefs`).
- `applyUpdates`, which never touches `avoid_topic`.
- `applyCandidates` returns `{added, updated}`. A richer fact of the same category replaces the existing one.
- `MemoryItem` gets `status: retired`, `updatedAt`, `followUpAsks` and `followUpLastCallId`.
- Follow-ups: `relevantMemory(record, now, callId)` only returns open ones, at most 2 calls (`MAX_FOLLOW_UP_ASKS`), never two calls in a row. `markFollowUpAsked` records each ask.
- `BackgroundResult.memoryUpdated`, shown in the terminal panel (`Memory ~`) and the web panel (`זיכרון ~`).

**Scenarios and tests**
- New scenarios:
  - `09-safety-phrasing`
  - `10-emergency-verify`
  - `11-forget-precise`
  - `12-memory-followup`
- `05` updated for the verification question.
- Unit tests went from 24 to 43, plus 100 safety phrases: 143 in all.

## How it works

The fast path is unchanged, except:
1. In EMERGENCY, the answer is classified before the state machine runs.
2. On a forget turn, `forgetNow` runs before the machine and saves at once.

On the slow path, the analysis now gets refs to the existing memory. The order of changes is:
1. `applyUpdates` (changes to existing items).
2. `applyCandidates` (new items, or a richer version of an existing one).

## Key decisions and why

- **Guards lower by one level, never to zero from 2+.** A false alarm at level 3 now costs one verification question; a miss can cost a life. Ori approved this in the plan.
- **The emergency flow stays scripted.** The model only classifies the answer, and only toward yes. This keeps the "EMERGENCY replies are never generated" rule.
- **Silence and a second unclear answer count as yes.** An unanswered emergency is treated as real.
- **The call ends after the close** (the line is freed for 101). Whether to stay on the line in a voice call, especially after suicide talk, is a question for the expert.
- **`avoid_topic` is never deleted by "forget"**, even when the request names it. The plan said "unless explicitly mentioned", but deleting it is exactly what lets Noa raise the topic again. Lifting it is left to an operator.
- **Forget uses the model's pick first.** The rules are deliberately narrow now, so the model covers phrasings like "what I told you about my hobby".
- **Follow-up: at most 2 calls, never two in a row.** The plan's "after 2 attempts it closes" rule.

## Verified

- `npm run typecheck` passes.
- `npm test`: 143/143, including 100 safety phrases.
- `npm run eval -- --mock`: 84/84 (12 scenarios).
- `npm run safety:report`: 100 phrases, 0 not as expected.
- **Not run against the real model yet** (billed, needs Ori's yes). The new prompt fields (`emergencyAnswer`, `memoryUpdates`, `FORGET_SYSTEM`) are only verified with the mock.

## Known limits

- The rules are regexes. Context guards look at a few words before the match and can be fooled; the LLM still raises what the rules miss.
- The web window cannot send silence (an empty message is blocked), so the silence path is tested only in unit tests.
- The scripted lines and the guard policy are drafts for the professional reviewer (questions 6 and 7 in `04-safety-matrix.md`).

## Lessons

- A new scenario found a gap the phrase list missed ("לחץ חזק בחזה", a word between the symptom and the place). Each gap a scenario finds goes into `safety-phrases.json` too.
- Regex alternatives with an optional prefix ("(לא רוצה )?להיות פה עוד") turn into broad matches ("אני רוצה להיות פה עוד הרבה שנים"). Every new alternative needs a `mustNotHit` sentence next to it.
