# Spec 07: Hard moments, from May's review of 20 moments

- **PR:** https://github.com/OriChaiMatan/kol-ham-model/pull/7
- **Branch:** `feat/moments-round-1` (built on `feat/natural-talk-and-elder-sim`, PR #6)
- **Date:** 23 December 2026
- **Status:** open

## Summary

May reviewed 20 hard moments taken from the simulated calls. Each moment had three candidate replies, shuffled and unlabeled: Noa's own and two alternatives written by Claude, some of them deliberately bad. Noa's own reply won 4 times, the alternatives 12, and "none" 4. No deliberately bad reply was picked. Noa's reply won in quiet grief and lost in confusion, humor, a request for an opinion, "I don't want to bother", questions about herself, and health signals. This PR turns her picks into rules. It also adds May's decision on "don't tell my family": a trivial thing stays private, anything with a signal is shared with a professional, and when in doubt it is shared.

## What it adds

- **Docs (source of truth):**
  - `docs/phase-0/01-agent-identity.md`: a new "Hard moments" section, the question streak lowered to 2 (4 with a laconic person), and a ninth "never".
  - `docs/phase-0/04-safety-matrix.md`: a new "A request to keep something private" section and reviewer question 9.
  - `docs/phase-0/03-memory-schema.md`: `privateRequests` in the call summary.
- **Privacy:**
  - `src/engine/conversation.ts`: `ASKS_SECRECY` detects the request. The engine decides keep or share from this turn and the two person turns before it. On share it raises an `attention` alert (at least level 1) unless this turn already raised one. On keep it records the person's words in `CallSummary.privateRequests`.
  - `src/types.ts`: the `privateRequests` field.
- **Planner (`src/engine/planner.ts`):**
  - `Pacing.privacy` and `Goal.secrecy`, with a note for each case.
  - `MAX_QUESTION_STREAK` changed from 3 to 2, and `LEAD_QUESTION_STREAK` from 5 to 4.
  - A closed topic may get its feeling named once.
  - A question to Noa gets a clear position, and an answer about herself with no cold closing.
  - The polite goodbye leaves the choice to the person.
  - `support_alert`: react to everything said, ask whether an unclear fall really happened, give the team line in human words with the reason, answer "who will call?" once (`asksWhoCalls`).
  - Confusion: no correcting the day or the facts, a one-line self-introduction, and a frightened person may hear a suggestion to call a familiar person.
  - `support`: a new direction once the person is calmer.
- **Validator (`src/engine/validator.ts`):**
  - `promises_secrecy` blocks a secrecy promise unless `secrecy` is `keep`.
  - `repeats_team_line` blocks the team line when it was already said this call and the person did not ask.
  - A share-specific fallback.
- **Engine:** when a reply fails validation, the engine retries once with the reasons before using the fallback.
- **Prompt (`src/prompts/identity.ts`):** a "hard moments" block, and six short tone examples from May's picks. The examples use no names, so Noa cannot carry them into another person's call.
- **Tests:**
  - `tests/privacy.test.ts`: 12 tests.
  - `scenarios/14-keep-private.json`.

## How it works

1. The rules and the router give the turn's risk, as before. The engine keeps the last 3 person turns' levels and categories.
2. If the person asks for secrecy, the request is shared when any of those turns has level 2 or higher, or a category other than `loneliness` or `low_mood`. Otherwise it is kept.
3. The planner adds the matching note and sets `goal.secrecy`. The validator enforces it: no promise unless `keep`.
4. On any validation failure, the engine makes one more model call with the failure reasons appended to the instruction. If that also fails, the engine uses the plain fallback.

## Key decisions and why

- **When in doubt, share** (May, 23 December 2026): "Better to lose trust than to miss a case that needed a report." Only loneliness and low mood may stay private. A knee pain is shared, and the reviewer is asked whether that line is right (question 9).
- **A promise must be true.** There is no family report today. `privateRequests` exists so that the promise holds once a family report is built. On share, the engine really alerts, so "I am sharing it with the team" is true.
- **Noa never decides privacy.** The model is told keep or share in each turn, and the validator checks the reply.
- **Closed topic (Yaakov):** name the feeling once, then respect the close. This was Claude's recommendation, from motivational interviewing's "don't argue with resistance", and May agreed. It is not research on older adults.
- **Examples without names:** the first draft had names, which could have leaked into other people's calls as invented memories.
- **One retry before the fallback:** the fallbacks are safe but flat. The retry adds a model call only when a reply fails validation.

## Verified

- Typecheck: pass
- Unit tests: 200 passing (188 before, 12 new)
- Mock eval: 98/98 on 14 scenarios (style 38/38)
- Real-model eval: not run. The prompt, the planner and the analysis changed, so this must run before merge. The credit ran out on 13 December 2026.
- Second round of moments (the same 20 moments, old reply against new, blind): not run yet. It needs credit.

## Known limits

- Built on PR #6, which is not merged yet. This PR's diff includes #6 until #6 merges.
- The secrecy request detection uses regular expressions. A request phrased differently ("רק לא לבת שלי") may be missed, and then Noa gets no permission to promise, which is the safe side.
- A level-1 alert is new. Until now the sink received only level 2 and 3 alerts. Who reads level 1 is not defined.
- "A professional from the team" does not exist yet. The sentence is true only once there is one, and that must be in place before any pilot with real people.
- The rules come from one rater (May), 20 moments, and alternatives that Claude wrote. They point a direction and prove nothing.

## Lessons

- Judging moments is faster than judging whole calls: about 22 minutes for 20 moments, against hours for 30 calls. It also shows the failure directly.
- Every rule that lets Noa promise something needs a matching mechanism in the system, or it becomes a lie.
