# Claude context: start here

The memory of this repo for Claude Code. Read this file at the start of every session, before changing code. Open a spec file when the task touches its area.

Git log says *what* changed. These files say *why*, how it works, and what is still open.

## The project in short

KolHam is an AI voice companion that calls elderly people in Hebrew, remembers them from call to call, notices change over time, and connects them to human help. The agent is "Noa" (נועה). This repo is the **conversation engine only, in text**. Telephony, voice, and an operator UI come later.

Principle: **the model handles the language, the system handles the process, a human makes the critical decisions.** The LLM never picks the conversation state, never lowers a risk level, and never writes an emergency reply.

Owner: Ori. Ori alone approves and merges PRs. `main` is protected.

## Specs (one per PR)

| # | Spec | What it covers | Status |
|---|---|---|---|
| 1 | [01-conversation-engine.md](01-conversation-engine.md) | The whole engine: architecture, safety, memory, state machine, LLM adapter, eval, latency | merged, 3 December 2026 |
| 2 | [02-readme-and-pr-history.md](02-readme-and-pr-history.md) | README, the PR history, the git workflow | merged, 3 December 2026 |
| 3 | [03-web-chat.md](03-web-chat.md) | Chat window in the browser (RTL, Messenger-style) | open |

## Current state

*Last updated: 6 December 2026, PR #3.*

- **Works:** text conversation engine, end to end, against the real model. 48/48 golden-set checks, 24/24 unit tests.
- **Latency:** first text about 3.2s (all Opus). Haiku for routing brings it to about 2.2s.
- **Default models:** all roles on `claude-opus-5-5`, effort low. Per-role override in `.env` (Ori's local `.env` routes with Haiku).
- **Ways to talk to Noa:** `npm run chat` (terminal), `npm run chat:web` (browser window, PR #3).
- **Not built:** LLM judge for conversation quality, CI, telephony (voice), operator UI, Supabase storage.
- **Blocking a pilot:** the safety matrix (`docs/phase-0/04-safety-matrix.md`) is a draft. It needs review by a qualified professional, and the emergency numbers in the scripts need verification.

## Open items (carried from PR to PR)

| Item | From | Notes |
|---|---|---|
| Bugs found in code review, 6 December 2026 | review | Not fixed yet. List below |
| Professional review of the safety matrix | #1 | Blocks any pilot with real people |
| Re-run `haiku-route` setup after the carry fix | #1 | Its one failure was the carry bug, fixed after the run |
| Decide the default model split | #1 | Opus everywhere vs Haiku for routing. Speed vs quality |
| LLM judge for conversation quality | #1 | Today only hard checks + style checks |
| CI (typecheck, test, mock eval on every PR) | #1 | No checks run on PRs yet |
| Latency levers for voice | #1 | Per-sentence validation for TTS, prompt caching for route, pre-recorded backchannel |
| Open questions in `docs/phase-0/02-conversation-map.md` | #1 | Call length; level 1 SUPPORT behavior |
| Collaborator permissions | #2 | Today any collaborator with write access could merge (0 approvals required). Fix: CODEOWNERS + code-owner review, admin bypass for Ori |

### Bugs found in review (6 December 2026, not fixed)

Ori paused these to build the chat window. Fix on a branch like `fix/safety-memory-review`, docs in `docs/phase-0/` first, a scenario per bug.

Safety (`src/safety/rules.ts`, `src/engine/planner.ts`):
1. "כואב לי בחזה" / "דוקר לי בחזה" → only L1 pain, not L3 chest pain.
2. "אני לא יכול/ה לנשום" → no hit (rule only has "לא מצליח לנשום").
3. "בא לי למות", "נמאס לי לחיות" → no hit. Rules are the floor when the LLM fails.
4. "הוא מרביץ לי" → no danger hit.
5. At risk level 2, an intent goal (ask_advice, ask_if_human) overrides `support_alert`, so the person is never told the team will call.
6. The emergency script uses only the current turn's categories: after a suicide trigger, the next turn ("כן") gets the generic script without ער"ן. Same for L3 carried from the slow path.

Memory (`src/memory/engine.ts`, `src/engine/conversation.ts`):
7. `forget("הבן שלי")` also deletes "הבת שלי גרה בחיפה" ("שלי" counts as a match), and can delete `avoid_topic` items.
8. A blank or whitespace forget request deletes all memory (`sameFact` with an empty string).
9. Follow-ups are asked again in every call until the item expires (forever for permanent items).
10. A forget is saved only at `endCall`. If the process stops mid-call, an item deleted from a past call comes back.
11. Dedupe by substring drops a richer new fact that contains a short existing one.

Open questions (need Ori's decision, not bugs): "אני לא רוצה למות" triggers L3 (false positive, safe direction; for the safety review). In CLOSING any utterance ends the call, even "רגע, שכחתי לספר לך".

## How to add a spec (every PR)

1. Create `NN-short-name.md` in this folder, using the same sections as the others: Summary, What it adds, How it works, Key decisions and why, Verified, Known limits, Lessons.
2. Add a row to the Specs table above.
3. Update "Current state" and "Open items".
4. When a PR merges, set its status here and in its spec.
