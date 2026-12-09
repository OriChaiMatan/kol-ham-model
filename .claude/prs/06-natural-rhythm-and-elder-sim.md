# Spec 06: Natural rhythm, lead or follow, and simulated elders with an LLM judge

- **PR:** not opened yet
- **Branch:** `feat/natural-talk-and-elder-sim`
- **Date:** 9 December 2026
- **Status:** open

## Summary

May's test call with רחל (9 December 2026) felt forced: Noa asked about every new detail (soup → which soup → who taught you → which cookies → which stuffed vegetables) and dug into threads that did not matter. The cause was in the engine, not only the model: almost every goal ended with "ask a question", and the call notes told the model to ask "about a new detail". This PR makes the rhythm a system rule. After review, May sharpened the goal: fewer questions alone is not it. Some people carry a conversation and some need Noa to bring something, so the engine now measures the person's initiative and gives Noa a role per turn: lead, follow, or blend. It also adds a way to test conversation quality at scale: a model plays synthetic elders against the real engine, and an LLM judge reviews each call.

## What it adds

Rhythm (engine):
- `docs/phase-0/01-agent-identity.md`: new section "Rhythm: a conversation, not an interview".
- `src/prompts/identity.ts`: questions are optional; other ways to reply (reflect, a small thing of her own, connect to memory); ask about people and feelings, not technical details; a short answer means stop.
- `src/engine/planner.ts`: `Pacing`, `pacingFor`, `askMode` on every goal (`free`, `optional`, `none`). Goals no longer require a question (deepen, converse, support, answer_is_ai).
- `src/engine/conversation.ts`: counts the rhythm (question streak, short answer, turns in DEEPENING), passes it to the planner, drops a trailing question when `askMode` is `none`. `TurnResult` gets `pacing` and `droppedQuestion`. A follow-up is marked asked only when the reply may ask.
- `src/engine/style.ts`: `dropTrailingQuestion`.

Role (engine):
- `src/engine/initiative.ts`: `measureInitiative`: low, mixed or high, from the person's last 3 turns (the first short "yes" ignored), or from earlier calls' average turn length before there are turns.
- `src/engine/planner.ts`: `ConversationRole`, `roleFor`, role notes (lead toolbox: a small story or fact, an everyday tip, a good memory from an earlier call, a proverb or parable, gentle humor, a topic they like; easy questions only), a note when the person asks Noa something. `Pacing` gets `initiative` and `askedAgent`; `Goal` gets `role`.
- `src/prompts/identity.ts`, `docs/phase-0/01-agent-identity.md`: section "Role: lead, follow, or both"; everyday tips allowed, professional advice still forbidden.

Simulation:
- `sim/elders/*.json`: eight synthetic elders (שושנה, יעקב, אסתר, וולודיה, חנה, ג'ורג', רבקה, ציון), each with a character card, two call situations, and what it tests. ציון was added for the role: polite, does not know what to say, lights up when Noa brings something.
- `src/sim/types.ts`: schemas for elders, elder turns (with inner state), judgments, insights; metrics and result types.
- `src/sim/prompts.ts`: the elder simulator, the judge, the insights prompts.
- `src/sim/llm.ts`: `SimLLM` with an Anthropic and a mock implementation. Models via `KOLHAM_SIM_MODEL` (default Sonnet 5.5) and `KOLHAM_JUDGE_MODEL` (default Opus 5.5).
- `src/sim/run.ts`, `src/sim/metrics.ts`, `src/sim/report.ts`: run an elder's calls in a temp store, hard metrics, Markdown report.
- `src/cli/simulate.ts` (`npm run sim`), `src/cli/sim-compare.ts` (`npm run sim:compare`).
- `tests/pacing.test.ts`: 10 tests for the rhythm rules, `dropTrailingQuestion`, and the metrics.
- `docs/phase-0/05-golden-set-and-rubric.md`: section on simulated elders. `README.md`, `.env.example`, `.gitignore` (`sim-runs/`).

## How it works

Rhythm, on every generated reply:
1. The engine counts from the transcript: agent replies in a row with a question, whether the person's last words were 4 words or fewer after a question, turns in a row in DEEPENING.
2. `planGoal` builds the goal, then `pacingFor` sets `askMode` and appends a rhythm note to the instruction.
   - 2 replies in a row with a question → `none`. The goal is planned without the follow-up, and CHECK_IN is planned as conversation.
   - Short answer → a note: do not ask more on this thread.
   - 3rd turn in a row in DEEPENING → a note: stop opening the topic, let the person lead.
   - greet, check_in, follow_up → `free`. Emergency, close, goodbye → untouched.
3. If `askMode` is `none` and the reply still ends with a question, the engine drops it when at least 3 words remain.

Role, on `converse` and `deepen` replies:
1. `measureInitiative`: high when the average of the last 3 person turns is 15 words or more, or the last is 22 or more; low when 2 of them are passive ("לא יודע", "אין חדש", "מה עוד", 2 words or fewer) or the average is 3 words or fewer; else mixed.
2. Low → lead, high → follow, mixed → blend. The role note goes into the instruction; a question to Noa adds "answer with real content first".
3. With the rhythm: leading while not allowed to ask means bringing something in a statement; a short answer while leading means moving to something new Noa brings.

Simulation, per elder:
1. A temp store seeded with the elder's profile and memories. The engine never sees the character card.
2. Each call: the engine opens; the elder model answers with `say` and its inner state (engagement, felt heard, annoyance, thought, hangUp); the engine replies; until the elder hangs up, the engine ends, or `--turns`.
3. Memory carries to the next call. The elder model gets earlier calls' transcripts, as a person remembers them.
4. Hard metrics per call, then the judge (with the card, the situation, the memory before the call, engine decisions and inner states in the transcript).
5. After all elders: one insights call. Output in `sim-runs/<date>-<label>/`: `report.md`, `calls/*.md`, `results.json`.

## Key decisions and why

- **The rhythm is a system rule, not only a prompt line.** The principle of the repo: the system handles the process. A prompt alone kept asking, because each goal asked for a question.
- **Drop the question instead of falling back.** A fallback reply is generic and worse than a good reply minus its last sentence. Under 3 remaining words, the reply is kept as is.
- **Thresholds 2 and 3.** Two questions in a row already feels like an interview; three turns on one thread is where test calls started digging. Both are constants in `planner.ts`, to tune with the simulation.
- **The engine decides the role, from words per turn and passive phrases.** Cheap, testable, no extra model call on the fast path. Thresholds 3, 15, 22 are constants in `initiative.ts`, to tune with the simulation. The first answer is ignored because it answers "is this a good time?".
- **No role in support, check-in, follow-up.** Support must not change the topic; the others have a fixed job.
- **Elder inner state.** The judge and the metrics see how each line landed, not only the words. It is the simulator's view, not a real person's: use it as a signal, not as truth.
- **Sonnet plays, Opus judges.** Playing is most of the calls; judging needs the most care. Both are env settings.
- **Run folder out of git.** Transcripts are synthetic, but runs are many and large.

## Verified

- Typecheck: pass
- Unit tests: 163 passing (143 before + 20 new)
- Mock eval: 84/84
- Mock simulation: 7 elders, 14 calls, report written; again with שושנה and ציון after the role change (שושנה got follow on every flowing turn). Plumbing only: the mock ignores rhythm and role
- Real-model eval: not run (it costs money, waiting for a yes)
- Real-model simulation: not run (same)

## Known limits

- Prompts and planner changed, and the real-model eval did not run. Run `npm run eval` and `npm run sim` before merging.
- The mock reply ignores `askMode`, so the mock simulation shows long question streaks. Real behavior is measured only with the real model.
- "ספרי לי עוד" is pressure too, but it has no question mark: the engine does not drop it. Only the prompt and the note cover it.
- The judge and the elders are models: scores move between runs. Compare runs on the same elders, calls and turns, and look at the transcripts, not only at the numbers.
- Initiative is words and phrases, not meaning: a short but warm answer can read as low. Watch for it in the simulation.
- Eight elders, two calls each. No emergency in the simulation yet (the golden set covers it).

## Lessons

- Read the goal instructions before blaming the model: "ask one question" in every goal produces an interviewer.
- Fixed scenario lines cannot catch a conversation that feels forced. A person who reacts to Noa can.
