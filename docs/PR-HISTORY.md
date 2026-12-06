# PR History

The memory of this repo: what each PR built, why, what was verified, and what it left open.
Git log says *what* changed. This file says *why*, and what is still open.

**For Claude:** read this file at the start of every session, before changing code.
Every PR adds one entry at the top of "Entries" and updates "Current state".

---

## Current state

*Last updated: 6 December 2026, PR #3.*

- **Works:** text conversation engine, end to end, against the real model (Claude Opus 5.5). 48/48 golden-set checks, 24/24 unit tests.
- **Latency:** first text about 3.2s (all Opus). Haiku for routing brings it to about 2.2s.
- **Default models:** all roles on `claude-opus-5-5`, effort low. Per-role override in `.env`.
- **Chat window:** `npm run chat:web` opens a local RTL chat page in the browser (dev tool, same engine as the terminal chat).
- **Not built:** LLM judge for conversation quality, CI, telephony (voice), operator UI, Supabase storage.
- **Blocking a pilot:** the safety matrix (`docs/phase-0/04-safety-matrix.md`) is a draft. It needs review by a qualified professional, and the emergency numbers in the scripts need verification.

### Open items (carried from PR to PR)

| Item | From | Notes |
|---|---|---|
| Professional review of the safety matrix | #1 | Blocks any pilot with real people |
| Re-run `haiku-route` setup after the carry fix | #1 | Its one failure was the carry bug, fixed after the run |
| Decide the default model split | #1 | Opus everywhere vs Haiku for routing. Speed vs quality |
| LLM judge for conversation quality | #1 | Today only hard checks + style checks |
| CI (typecheck, test, mock eval on every PR) | #1 | No checks run on PRs yet |
| Latency levers for voice | #1 | Per-sentence validation for TTS, prompt caching for route, pre-recorded backchannel |
| Open questions in `docs/phase-0/02-conversation-map.md` | #1 | Call length; level 1 SUPPORT behavior |

---

## Entries

### #3: Chat window in the browser

- **PR:** https://github.com/OriChaiMatan/kol-ham-model/pull/3
- **Branch:** `feat/web-chat`
- **Date:** 6 December 2026
- **Status:** open

**What it adds**
- `npm run chat:web`: a local server (`src/web/server.ts`, Node `http`, no new dependencies) and one page (`src/web/index.html`).
- The page: Hebrew RTL chat bubbles, persona picker, mock-model switch, engine panel per turn (intent, state, risk with reasons, goal, alert, latency), the slow path when it lands (summary, memory added, late alert), and the active memory list.
- Ctrl+C in the terminal saves the open call before the server stops.
- Design: white with blue tones, Messenger-style bubbles (person in blue, Noa in light gray). Risk levels keep their own colors.

**Key decisions and why**
- **Browser page, not Electron.** Lighter to build and keep. Can grow into the operator view later.
- **Listens on 127.0.0.1 only, one call at a time.** It is a dev tool; requests are queued so turns never overlap on the engine.
- **RTL:** `dir="rtl"` on the page, `unicode-bidi: plaintext` on messages so mixed Hebrew/English/numbers render right. Engine labels stay LTR inside isolated spans.

**Verified**
- In the browser with the mock model: mixed Hebrew text with English and a time renders correctly; memory added in the slow path shows; an emergency turn shows the scripted reply and the L3 alert; ending the call saves the summary.
- `npm run typecheck`, `npm test`, `npm run eval -- --mock` pass.

**Known limits**
- Not tested against the real model in the window (same engine as `npm run chat`, which is).
- Single user, single call. Not meant to be exposed beyond this computer.

### #2: README update and PR history

- **PR:** https://github.com/OriChaiMatan/kol-ham-model/pull/2
- **Branch:** `docs/readme-and-pr-history`
- **Date:** 3 December 2026
- **Status:** merged, 3 December 2026

**What it adds**
- `README.md` rewritten: setup from clone, all commands, two-path architecture, model config and latency table, repo workflow, current status.
- This file, `docs/PR-HISTORY.md`.
- `CLAUDE.md`: read this file at session start; every PR adds an entry; never merge.

**Key decisions and why**
- **A PR history file** so every new Claude session knows what exists and why, not only what git log shows.
- **Written in English** (its main reader is Claude). README stays in Hebrew.

**Lesson**
- This commit was first pushed to the PR #1 branch after #1 was already merged, so it never reached `main`. Before pushing, check the PR is still open (`gh pr view <n> --json state`). After a merge, start a new branch from `origin/main`.

### #1: Conversation engine V1 (text only)

- **PR:** https://github.com/OriChaiMatan/kol-ham-model/pull/1
- **Branch:** `feat/conversation-engine-v1`
- **Date:** 3 December 2026
- **Status:** merged, 3 December 2026

**What it adds**
- Phase 0 specs in `docs/phase-0/` (identity, conversation map, memory schema, safety matrix, golden set).
- The engine: XState machine (8 states), planner, validator, style rules, two-path turn in `src/engine/conversation.ts`.
- Safety: Hebrew rules (levels 1 to 3) + LLM suggestion, final level = max. Alerts to `data/alerts.jsonl`.
- Memory: permanent and temporary items with expiry and provenance, forget requests (also redacted from the transcript), trends against the person's own baseline.
- LLM behind `LLMAdapter`: Anthropic adapter (structured output with Zod, streamed reply) and a deterministic mock.
- CLI: `chat` with an engine panel, `eval` over 8 scenarios, `compare-latency.sh`.
- 3 synthetic personas, 8 scenarios, 24 unit tests.

**Key decisions and why**
- **Two-path turn.** The person waits only for route + reply. Full analysis and memory run after the reply. Cut first-text latency without losing memory quality.
- **Emergency is scripted.** The model never improvises at risk level 3.
- **Only late risk of level 2+ carries into the next turn.** A late level 1 carried over pushed cheerful turns into SUPPORT.
- **Forget is handled on the fast path**, and the slow path is skipped on that turn, so a forgotten item is never re-saved.
- **Replies capped at 30 words, no repeated questions** (Jaccard ≥ 0.5 counts as a repeat). Long or repeated questions were the main quality complaint.
- **Opus as the default** for every role until the speed/quality trade-off is decided.

**Verified**
- Real model, all Opus: 48/48 checks. First text p50 3.2s, full reply p50 3.8s.
- `haiku-route`: 47/48, first text 2.2s. `haiku-all`: 46/48, first text 1.5s.
- `npm run typecheck`, `npm test` (24/24), `npm run eval -- --mock` all pass.

**Known limits**
- Safety matrix is a draft (see Current state).
- Phase 0 docs are in English with Hebrew examples.
- JSON file storage only.
