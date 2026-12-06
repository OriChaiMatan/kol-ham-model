# KolHam Model

Conversation engine for KolHam: an AI voice companion that calls elderly people, remembers them over time, notices change, and connects them to human help. This repo is the engine only (text). Telephony and UI come later.

## Principle

The model handles the language, the system handles the process, a human makes the critical decisions.
- The LLM never chooses the conversation state. It returns a structured analysis; `src/engine/machine.ts` decides.
- The LLM can raise a risk level, never lower what `src/safety/rules.ts` found.
- EMERGENCY replies are scripted (`src/engine/planner.ts`), never generated.
- Every reply goes through `src/engine/validator.ts`; on failure a safe fallback is used.

## Start here

Read `.claude/README.md` at the start of every session: the project in short, current state, open items, known bugs, and an index of specs (one per PR). Open a spec (`.claude/prs/NN-*.md`) when the task touches its area. Plans live in `.claude/plans/`, project skills in `.claude/skills/`.

## Source of truth

`docs/phase-0/` defines behavior. Change the doc first, then the code, then add or update a scenario in `scenarios/`.

## Rules

- Synthetic personas only. Never put a real person's data, transcript, or phone number in this repo.
- `data/` and `.env` stay out of git.
- The LLM sits behind `LLMAdapter` (`src/llm/adapter.ts`). Engine code never imports a provider SDK directly.
- Storage sits behind `MemoryStore`. Supabase replaces `JsonFileStore` without engine changes.
- Before a change is done: `npm run typecheck`, `npm test`, `npm run eval -- --mock`. Run `npm run eval` against the real model when prompts, planner, or analysis change (it costs money: ask first).
- Git: `main` is protected. Work on a branch, open a PR, and never merge. Only Ori approves and merges. Before pushing to a PR branch, check the PR is still open (`gh pr view <n> --json state`); after a merge, branch again from `origin/main`.
- Every PR adds a spec `.claude/prs/NN-short-name.md`. Write it with the `/pr-spec` skill (`.claude/skills/pr-spec/SKILL.md`), so all specs share one format; it also adds the index row and updates "Current state" and open items in `.claude/README.md`. The `pr-spec` GitHub check fails a PR without a spec. Update `README.md` when commands or status change.
- The safety matrix is a draft until reviewed by a qualified professional. No pilot with real people before that.
