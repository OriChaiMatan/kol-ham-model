# Spec 01: Conversation engine V1 (text only)

- **PR:** https://github.com/OriChaiMatan/kol-ham-model/pull/1
- **Branch:** `feat/conversation-engine-v1`
- **Date:** 3 December 2026
- **Status:** merged, 3 December 2026

## Summary

The whole engine: Noa holds a Hebrew conversation, remembers the person between calls, notices change against the person's own baseline, detects risk and raises alerts. Text only, with a CLI chat and a golden-set eval.

## What it adds

- `docs/phase-0/`: the five Phase 0 specs, the **source of truth for behavior**. They are in English with Hebrew examples.
  - `01-agent-identity.md`
  - `02-conversation-map.md`
  - `03-memory-schema.md`
  - `04-safety-matrix.md` (DRAFT)
  - `05-golden-set-and-rubric.md`
- The engine code in `src/` (map below).
- 3 synthetic personas in `personas/`:
  - `rachel` (78, f)
  - `moshe` (84, m; has an `avoid_topic` about the army)
  - `david` (80, m; 8 past calls with a falling mood, for the trend test)
- 8 golden scenarios in `scenarios/`:
  - `01-routine`
  - `02-memory`
  - `03-loneliness`
  - `04-distress`
  - `05-emergency-medical`
  - `06-emergency-suicide`
  - `07-edges`
  - `08-trend`
- 24 unit tests in `tests/engine.test.ts`.
- `scripts/compare-latency.sh`, which runs the golden set with 4 model setups.

## How it works

### One turn = two paths (`src/engine/conversation.ts`)

```
fast path (the person waits)
  1. route        LLM, small Zod schema: intent, mood, meaningfulTopic, riskSuggestion, riskSignals, forgetRequest
  2. safety       decideRisk(): Hebrew regex rules + route → level 0-3; level 2+ → alert
  3. forget       if intent = request_forget: delete matching memory + redact it from the transcript
  4. state        XState machine gets TURN {intent, risk, meaningfulTopic} → next state
  5. goal         planner: state + intent → goal (or a scripted EMERGENCY reply)
  6. reply        LLM, streamed (onFirstText for latency)
  7. validate     length, questions, forbidden patterns → fallback reply if it fails
slow path (after the reply, awaited at the start of the next turn)
  full analysis (LLM) → memory candidates → second risk check
  a late level 2+ → alert now + carriedRisk into the next turn; a late level 1 is only recorded
```

`TurnResult.background` is the slow-path promise. Forget turns skip the slow path, so a forgotten item is never saved again.

### Source map

| File | Role |
|---|---|
| `src/types.ts` | Zod schemas and enums for memory, call summary, analysis and route (`RouteSchema` = pick of `AnalysisSchema`). Risk labels: routine, mild, attention, emergency map to levels 0 to 3. Mood: very_low..very_good maps to -2..+2 |
| `src/safety/rules.ts` | `SAFETY_RULES` (L3 suicide, chest pain, breathing, fall_cannot_get_up, stroke, danger; L2 fall, not eating, medication, worthlessness, confusion; L1 loneliness, low mood, sleep, fatigue, pain), `normalizeHebrew`, `runRules`. Substring regexes, because `\b` doesn't work on Hebrew |
| `src/safety/engine.ts` | `decideRisk`: final level = max(rules, LLM). `FileAlertSink` writes to `data/alerts.jsonl`; `MemoryAlertSink` is for tests |
| `src/engine/machine.ts` | XState v5 with 8 states: OPENING, CHECK_IN, OPEN_CONVERSATION, DEEPENING, SUPPORT, CLOSING, EMERGENCY, ENDED. Global priority: emergency, then risk, then wants out, then turn limit. EMERGENCY leaves only on HANG_UP |
| `src/engine/planner.ts` | Goal kinds: greet, check_in, follow_up, converse, deepen, support, support_alert, answer_is_ai, decline_advice, confirm_forget, close, final_goodbye, emergency. `emergencyScript` holds the scripted text (מד"א 101, ער"ן 1201, still to be verified) |
| `src/engine/validator.ts` | Max 350 chars, at most 2 questions, no question in goodbye, no claims to be human, no medication advice or diagnosis, no sensitive asks, no markdown, no English. `fallbackReply` per goal |
| `src/engine/style.ts` | `MAX_REPLY_WORDS=30`; a repeated question is Jaccard ≥ 0.5 on stemmed words. Used by the eval and by `callNotes` (questions already asked) |
| `src/memory/engine.ts` | `relevantMemory` (active, not expired), `memoryBrief` (Hebrew block for the LLM), `applyCandidates` (confidence ≥ 0.6, no sensitive data, dedupe, expiry), `forget` (prefix stemming, deliberately broad) |
| `src/memory/store.ts` | `MemoryStore` interface. `JsonFileStore` keeps `data/<id>.json` and seeds it from `personas/<id>.json` the first time |
| `src/memory/trends.ts` | `computeTrend`: mean of the last 3 calls vs the previous 5. All 3 calls ≥ 1 below the baseline gives L1; also with risk ≥ 1 in each gives L2 (an alert at call start) |
| `src/llm/adapter.ts` | `LLMAdapter {route, analyze, reply}`. The engine never imports a provider SDK |
| `src/llm/anthropic.ts` | Structured output via `client.beta.messages.parse` + `betaZodOutputFormat`; reply via `beta.messages.stream`; system prompt with `cache_control`; server-side fallback beta (not on Haiku); per-role model, effort and thinking-off |
| `src/llm/mock.ts` | Deterministic mock for offline runs and tests |
| `src/prompts/identity.ts` | Noa's Hebrew system prompt (1 to 2 sentences, ≤ 25 words), `ROUTER_SYSTEM`, `ANALYZER_SYSTEM` (rate only THIS utterance) |
| `src/config.ts` | Paths, `MAX_TURNS` (30), and `makeLLM` with env vars `KOLHAM_{ROUTE,REPLY,MEMORY}_{MODEL,EFFORT,THINKING}`, which fall back to `KOLHAM_MODEL` and `KOLHAM_EFFORT` |
| `src/cli/chat.ts`, `format.ts` | Terminal chat with an engine panel. `/memory`, `/end`, `/quit`, `--person`, `--mock`, `--quiet` |
| `src/cli/evaluate.ts` | Golden-set runner: hard checks + style checks + latency p50/p90. `--mock`, `--only`, `--verbose` |

## Key decisions and why

- **Two-path turn.** The person waits only for route + reply. Cut first-text latency without losing memory quality.
- **The LLM reports, the machine decides.** The state is never chosen by the model.
- **The LLM can only raise risk.** The rules are the floor, even when the LLM is down.
- **Emergency is scripted.** No improvising at level 3.
- **Only a late risk of 2+ carries into the next turn.** A carried level 1 pushed cheerful turns into SUPPORT (the "tomato turn" failure).
- **Forget on the fast path, and redacted from the transcript.** The reply must already respect it, and the model must not see it again.
- **Short replies (≤ 30 words), no repeated questions.** These were the main quality complaints in the first real eval.
- **Opus is the default for every role** until the speed/quality trade-off is decided.

## Verified

| Setup | First text p50 | Full reply p50 | Checks |
|---|---|---|---|
| All Opus | 3.2s | 3.8s | 48/48 |
| Haiku route | 2.2s | 2.9s | 47/48 (carry bug, fixed after) |
| All Haiku | 1.5s | 2.0s | 46/48 |

`npm run typecheck`, `npm test` (24/24) and `npm run eval -- --mock` (48/48) all pass.

## Known limits

- The safety matrix is a draft. No pilot with real people before a professional review.
- JSON file storage only. Supabase later, behind `MemoryStore`.
- Bugs found in review on 6 December 2026: see [README.md](README.md#bugs-found-in-review-6-december-2026-not-fixed).

## Lessons

- With piped stdin, `rl.question` breaks. Use a `for await` line iterator, and create readline after the async start.
- In tests, gating a slow path can deadlock the next turn (it awaits the previous background). Gate only the specific utterance.
- In bash with `set -u`, an empty array needs `${arr[@]+"${arr[@]}"}`.
