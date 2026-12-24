# Claude context: start here

The memory of this repo for Claude Code. Read this file at the start of every session, before changing code. Open a spec file when the task touches its area.

Git log says *what* changed. These files say *why*, how it works, and what is still open.

## Folder map

| Path | What |
|---|---|
| `README.md` | This file: the project in short, current state, open items, the spec index |
| `prs/` | One spec per PR, `NN-short-name.md` |
| `plans/` | Work plans that span several PRs |
| `skills/` | Project skills for Claude Code. `pr-spec` writes a PR's spec |
| `settings.local.json` | Personal Claude Code settings. Not in git |

## The project in short

KolHam is an AI voice companion that calls elderly people in Hebrew, remembers them from call to call, notices change over time, and connects them to human help. The agent is "Noa" (נועה). This repo is the **conversation engine only, in text**. Telephony, voice, and an operator UI come later.

Principle: **the model handles the language, the system handles the process, a human makes the critical decisions.** The LLM never picks the conversation state, never lowers a risk level, and never writes an emergency reply.

Owner: Ori. Ori alone approves and merges PRs. `main` is protected.

## Specs (one per PR)

| # | Spec | What it covers | Status |
|---|---|---|---|
| 1 | [01-conversation-engine.md](prs/01-conversation-engine.md) | The whole engine: architecture, safety, memory, state machine, LLM adapter, eval, latency | merged, 3 December 2026 |
| 2 | [02-readme-and-pr-history.md](prs/02-readme-and-pr-history.md) | README, the PR history, the git workflow | merged, 3 December 2026 |
| 3 | [03-web-chat.md](prs/03-web-chat.md) | Chat window in the browser (RTL, Messenger-style) | merged, 6 December 2026 |
| 4 | [04-safety-emergency-memory.md](prs/04-safety-emergency-memory.md) | Safety rules + phrase list, emergency flow, precise forget, memory updates (plan stages A to D) | merged, 6 December 2026 |
| 5 | [05-claude-folder-and-pr-spec.md](prs/05-claude-folder-and-pr-spec.md) | `.claude/` layout (prs, plans, skills), `/pr-spec` skill, GitHub check, PR template | merged |
| 6 | [06-natural-rhythm-and-elder-sim.md](prs/06-natural-rhythm-and-elder-sim.md) | Rhythm rules, lead or follow by the person's initiative, simulated elders with an LLM judge (`npm run sim`) | merged, 15 December 2026 |
| 7 | [07-hard-moments.md](prs/07-hard-moments.md) | Rules from May's review of 20 hard moments; "don't tell my family" gets an honest line, never a promise; money and mistreatment signals; validator retry | open |

Plan: [plans/model-improvements.md](plans/model-improvements.md) (stages A to F; A to D in PR #4).

## Current state

*Last updated: 24 December 2026, spec 07 after Ori's review.*

- **Works:** text conversation engine, end to end. Real model: 92/92 on 13 scenarios (13 December 2026, before spec 07). Mock: 98/98 on 14 scenarios. 232 unit tests, including 112 safety phrases.
- **Safety:** rules tested against `tests/safety-phrases.json`; EMERGENCY is a scripted flow with a verification question; report for the reviewer via `npm run safety:report`.
- **Memory:** updated in place, follow-ups asked at most twice, forget is precise and saved at once.
- **Latency:** first text about 3.2s (all Opus). Haiku for routing brings it to about 2.2s.
- **Default models:** all roles on `claude-opus-5-5`, effort low. Per-role override in `.env` (Ori's local `.env` routes with Haiku).
- **Ways to talk to Noa:** `npm run chat` (terminal), `npm run chat:web` (browser window, PR #3).
- **PR standard:** every PR adds a spec in `prs/`, written with `/pr-spec`; the `pr-spec` GitHub check fails a PR without one.
- **Stance:** Noa carries the conversation with warm curiosity: a real reaction, then one warm question; easy questions and offers for a person who struggles, room for a storyteller; one unknown area of life offered per call; advice only to lift the mood (call a grandchild, a favorite song); never on health, medication, diet, sleep, exercise, money, legal matters or life decisions, where Noa refers to the doctor, pharmacist or someone trusted (spec 06, Ori's decision).
- **Simulation:** `npm run sim` runs 8 synthetic elders (`sim/elders/`) against the real engine, with an LLM judge and an insights report in `sim-runs/` (spec 06). Last run 3.7/5 on 8 elders × 2 calls (13 December 2026).
- **Privacy:** Noa never promises secrecy. "Don't tell my family" gets one honest line (she does not call the family to tell, but shares with the team if something worries her). With a health, safety or risk signal anywhere in the call she says she shares it, and the team gets an alert (spec 07, May's and Ori's decision).
- **Not built:** CI for tests, telephony (voice), operator UI, Supabase storage.
- **Blocking a pilot:** the safety matrix (`docs/phase-0/04-safety-matrix.md`) is a draft. It needs review by a qualified professional, and the emergency numbers in the scripts need verification.

## Open items (carried from PR to PR)

| Item | From | Notes |
|---|---|---|
| Plan stages E (conversation, level 1) and F (trends, latency) | plan | Not started |
| Make `pr-spec` a required status check | 5 | The check runs on every PR but blocks merging only once branch protection requires it. Needs Ori's yes |
| Professional review of the safety matrix | #1 | Blocks any pilot with real people |
| Re-run `haiku-route` setup after the carry fix | #1 | Its one failure was the carry bug, fixed after the run |
| Decide the default model split | #1 | Opus everywhere vs Haiku for routing. Speed vs quality |
| Real-model check of the last three spec-06 fixes | 6 | Sim clock, question complaints, narrower `ask_advice`: mock only (credit ran out). Run `npm run eval` and `npm run sim -- --elders yaakov,esther` |
| Questions still in ~60% of replies; Noa rarely leads for a laconic person | 6 | Streak lowered to 2 (4 with a laconic person) in spec 07. Check in the next sim |
| Real-model eval and moments round 2 for spec 07 | 7 | Prompt and planner changed; mock only. Needs credit |
| Who reads level-1 alerts, and who is "the professional from the team" | 7 | Must exist before any pilot with real people |
| Family report must leave out `privateRequests` | 7 | No family report exists yet |
| Team line said aloud for a confusion alert | 6 | Approved as is; ask Ori and the reviewer whether confusion alerts stay silent to the person |
| One alert per reason per call (level 2) | 6 | Approved by Ori (13 December 2026). Reviewer question 8 in `04-safety-matrix.md`: baseline conditions such as stable confusion |
| Emergency elders in the simulation | 6 | No simulated elder has a level-3 moment yet |
| CI (typecheck, test, mock eval on every PR) | #1 | No checks run on PRs yet |
| Latency levers for voice | #1 | Per-sentence validation for TTS, prompt caching for route, pre-recorded backchannel |
| Open questions in `docs/phase-0/02-conversation-map.md` | #1 | Call length; level 1 SUPPORT behavior (plan stage E) |
| Reviewer questions 6 and 7 in `04-safety-matrix.md` | 4 | Emergency lines, end vs stay on the line, the one-level guard policy |
| Collaborator permissions | #2 | Today any collaborator with write access could merge (0 approvals required). Fix: CODEOWNERS + code-owner review, admin bypass for Ori |

### Bugs found in review (6 December 2026)

All 11 fixed in PR #4 (see its spec). Still open, for Ori's decision: in CLOSING any utterance ends the call, even "רגע, שכחתי לספר לך" (plan stage E).

## How to add a spec (every PR)

Run `/pr-spec` (skill: `skills/pr-spec/SKILL.md`) once the PR's work is done. It:
1. Writes `prs/NN-short-name.md` with the fixed sections: Summary, What it adds, How it works, Key decisions and why, Verified, Known limits, Lessons.
2. Adds a row to the Specs table above.
3. Updates "Current state" and "Open items".

When a PR merges, set its status here and in its spec. The `pr-spec` check on GitHub (`.github/workflows/pr-spec.yml`) fails a PR that adds no spec.
