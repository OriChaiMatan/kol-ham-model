# Spec 07: Hard moments, from May's review of 20 moments

- **PR:** https://github.com/OriChaiMatan/kol-ham-model/pull/7
- **Branch:** `feat/moments-round-1` (built on PR #6, merged)
- **Date:** 23 December 2026
- **Status:** open

## Summary

May reviewed 20 hard moments taken from the simulated calls. Each moment had three candidate replies, shuffled and unlabeled: Noa's own and two alternatives written by Claude, some of them deliberately bad. Noa's own reply won 4 times, the alternatives 12, and "none" 4. No deliberately bad reply was picked. Noa's reply won in quiet grief and lost in confusion, humor, a request for an opinion, "I don't want to bother", questions about herself, and health signals. This PR turns her picks into rules. It also adds a rule for "don't tell my family": Noa never promises secrecy. She says one honest line, and with any health, safety or risk signal in the call she shares it with a professional and the team is alerted.

## What it adds

- **Docs (source of truth):**
  - `docs/phase-0/01-agent-identity.md`: a new "Hard moments" section, the question streak lowered to 2 (4 with a laconic person), and a ninth "never".
  - `docs/phase-0/04-safety-matrix.md`: a new "A request to keep something private" section and reviewer question 9.
  - `docs/phase-0/03-memory-schema.md`: `privateRequests` in the call summary.
- **Privacy:**
  - `src/engine/conversation.ts`: `ASKS_SECRECY` detects the request. The engine decides `no_signal` or `share` from the signals of the whole call (`callSignals`: rules, router and slow path). On share the team hears "asked to keep private", in this turn's alert or in a separate one, once per reason. On `no_signal` the person's words go to `CallSummary.privateRequests`.
  - `src/types.ts`: the `privateRequests` field.
- **Safety rules (`src/safety/rules.ts`):** money taken and forced signing (level 2, `money`), shouting, humiliation and being locked in (level 2, `mistreatment`), and dizziness (level 1, `dizziness`). Three new signal categories in `src/types.ts`. 13 new phrases in `tests/safety-phrases.json`. The same signals are named in the router and analysis prompts.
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
  - `promises_secrecy` blocks every secrecy promise. `missing_team_sharing` requires the answer to a privacy request to mention the team.
  - `repeats_team_line` blocks the team line when it was already said this call and the person did not ask.
  - A fallback for each privacy case, also in a goodbye.
- **Engine:** when a reply fails validation, the engine retries once with the reasons before using the fallback. The retry follows the question rule too.
- **Prompt (`src/prompts/identity.ts`):** a "hard moments" block, and six short tone examples from May's picks. The examples use no names, so Noa cannot carry them into another person's call.
- **Tests:**
  - `tests/privacy.test.ts`: 30 tests.
  - `scenarios/14-keep-private.json`.

## How it works

1. The rules and the router give the turn's risk, as before. The engine remembers every signal of the call that must be shared, late findings of the slow path included.
2. If the person asks for secrecy, the request is shared when the call has any level 2 or higher, or any category other than `loneliness` or `low_mood`. Otherwise Noa says the honest line.
3. The planner adds the matching note and sets `goal.secrecy`. The validator blocks any promise and checks that the team is mentioned.
4. On any validation failure, the engine makes one more model call with the failure reasons appended to the instruction. If that also fails, the engine uses the plain fallback.

## Key decisions and why

- **When in doubt, share** (May, 23 December 2026): "Better to lose trust than to miss a case that needed a report." Only loneliness and low mood need no sharing. A knee pain is shared, and the reviewer is asked whether that line is right (question 9).
- **No promise at all** (Ori, 24 December 2026). The first version let Noa promise when no signal was found. Detection always misses some phrasing ("המטפלת צועקת עליי" was missed), and then the promise is a lie. The honest line is true in both cases. The price: it is a little less warm than "I won't tell", and some people may open up less. `privateRequests` stays, so a future family report respects the wish.
- **The whole call, not the last 3 turns:** a fall told 4 turns before the request was not counted.
- **Money and mistreatment are separate categories.** The team is alerted once per category per call. While both were `danger`, a shouting caregiver told after missing money raised no alert.
- **Noa never decides privacy.** The model is told `no_signal` or `share`, and the validator checks the reply.
- **Closed topic (Yaakov):** name the feeling once, then respect the close. This was Claude's recommendation, from motivational interviewing's "don't argue with resistance", and May agreed. It is not research on older adults.
- **Examples without names:** the first draft had names, which could have leaked into other people's calls as invented memories.
- **One retry before the fallback:** the fallbacks are safe but flat. The retry adds a model call only when a reply fails validation.

## Verified

- Typecheck: pass
- Unit tests: 232 passing (189 on main, 43 new)
- Mock eval: 98/98 on 14 scenarios (style 38/38)
- Real-model eval: not run. The prompt, the planner and the analysis changed, so this must run before merge. The credit ran out on 13 December 2026.
- Second round of moments (the same 20 moments, old reply against new, blind): not run yet. It needs credit.

## Known limits

- The request detection uses regular expressions, so an unusual phrasing ("רק לא לבת שלי") may be missed. Noa still cannot promise: the validator blocks a promise in every reply.
- Signals are also found by phrases, so an unusual one may be missed by the rules. Then only the model can catch it, and that was not tested with the real model.
- One level-2 alert per category per call. The catch-all `other` is still one category, so two unrelated `other` findings by the model in one call raise one alert.
- A level-1 alert is new. Until now the sink received only level 2 and 3 alerts. Who reads level 1 is not defined.
- "A professional from the team" does not exist yet. The sentence is true only once there is one, and that must be in place before any pilot with real people.
- The rules come from one rater (May), 20 moments, and alternatives that Claude wrote. They point a direction and prove nothing.

## Lessons

- Judging moments is faster than judging whole calls: about 22 minutes for 20 moments, against hours for 30 calls. It also shows the failure directly.
- Every rule that lets Noa promise something needs a matching mechanism in the system, or it becomes a lie. When the mechanism cannot be complete, do not promise.
