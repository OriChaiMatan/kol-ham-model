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
| 3 | [03-web-chat.md](03-web-chat.md) | Chat window in the browser (RTL, Messenger-style) | merged, 6 December 2026 |
| 4 | [04-safety-emergency-memory.md](04-safety-emergency-memory.md) | Safety rules + phrase list, emergency flow, precise forget, memory updates (plan stages A to D) | open |

Plan: [plan-model-improvements.md](plan-model-improvements.md) (stages A to F; A to D in PR #4).

## Current state

*Last updated: 6 December 2026, PR #4.*

- **Works:** text conversation engine, end to end. Real model: 48/48 on the first 8 scenarios (before PR #4). Mock: 84/84 on 12 scenarios. 143 unit tests, including 100 safety phrases.
- **Safety:** rules tested against `tests/safety-phrases.json`; EMERGENCY is a scripted flow with a verification question; report for the reviewer via `npm run safety:report`.
- **Memory:** updated in place, follow-ups asked at most twice, forget is precise and saved at once.
- **Latency:** first text about 3.2s (all Opus). Haiku for routing brings it to about 2.2s.
- **Default models:** all roles on `claude-opus-5-5`, effort low. Per-role override in `.env` (Ori's local `.env` routes with Haiku).
- **Ways to talk to Noa:** `npm run chat` (terminal), `npm run chat:web` (browser window, PR #3).
- **Not built:** LLM judge for conversation quality, CI, telephony (voice), operator UI, Supabase storage.
- **Blocking a pilot:** the safety matrix (`docs/phase-0/04-safety-matrix.md`) is a draft. It needs review by a qualified professional, and the emergency numbers in the scripts need verification.

## Open items (carried from PR to PR)

| Item | From | Notes |
|---|---|---|
| Real-model eval after PR #4 | 4 | New prompt fields (emergencyAnswer, memoryUpdates, forget selection) checked only with the mock |
| Plan stages E (conversation, level 1) and F (trends, latency) | plan | Not started |
| Enforce the spec-per-PR rule | 4 | Next PR: GitHub Action + PR template + a skill that writes the spec |
| Professional review of the safety matrix | #1 | Blocks any pilot with real people |
| Re-run `haiku-route` setup after the carry fix | #1 | Its one failure was the carry bug, fixed after the run |
| Decide the default model split | #1 | Opus everywhere vs Haiku for routing. Speed vs quality |
| LLM judge for conversation quality | #1 | Today only hard checks + style checks |
| CI (typecheck, test, mock eval on every PR) | #1 | No checks run on PRs yet |
| Latency levers for voice | #1 | Per-sentence validation for TTS, prompt caching for route, pre-recorded backchannel |
| Open questions in `docs/phase-0/02-conversation-map.md` | #1 | Call length; level 1 SUPPORT behavior (plan stage E) |
| Reviewer questions 6 and 7 in `04-safety-matrix.md` | 4 | Emergency lines, end vs stay on the line, the one-level guard policy |
| Collaborator permissions | #2 | Today any collaborator with write access could merge (0 approvals required). Fix: CODEOWNERS + code-owner review, admin bypass for Ori |

### Bugs found in review (6 December 2026)

All 11 fixed in PR #4 (see its spec). Still open, for Ori's decision: in CLOSING any utterance ends the call, even "רגע, שכחתי לספר לך" (plan stage E).

## How to add a spec (every PR)

1. Create `NN-short-name.md` in this folder, using the same sections as the others: Summary, What it adds, How it works, Key decisions and why, Verified, Known limits, Lessons.
2. Add a row to the Specs table above.
3. Update "Current state" and "Open items".
4. When a PR merges, set its status here and in its spec.
