---
name: pr-spec
description: Write the Claude spec for the current PR in .claude/prs/ (one per PR, same sections every time), add its row to the index in .claude/README.md, and update Current state and Open items. Use before opening a PR, or when asked to write or update a PR spec.
---

# PR spec

Every PR in this repo adds one spec file, `.claude/prs/NN-short-name.md`. It is the memory Claude reads in later sessions: git says *what* changed, the spec says *why*, how it works, and what is still open. The `pr-spec` GitHub check fails a PR without one.

## When

- The PR's work is done and checks have run, before `gh pr create`.
- Again after the PR opens, to fill in its link.
- When the PR changes after review: update the same spec, never add a second one.

## Steps

1. **Find the number.**
   - If this branch already has a spec (`git diff --name-only origin/main...HEAD -- .claude/prs/`), update that file instead.
   - Otherwise `NN` = the highest number in `.claude/prs/` plus 1, two digits.
   - `NN` matches the spec count, not the GitHub PR number. Use the real PR number in the header.
2. **Gather the facts.** Read them, don't guess:
   - `git log --oneline origin/main..HEAD`
   - `git diff --stat origin/main...HEAD`, then the diff of the files that matter
   - The results of `npm run typecheck`, `npm test`, `npm run eval -- --mock` (run them if not run since the last change)
   - Whether the real-model eval ran. If prompts, planner or analysis changed and it did not run, say so under Known limits.
   - Decisions and lessons from this session's conversation with Ori
3. **Write the spec** with the template below. Short name: kebab-case, 2 to 4 words.
4. **Update `.claude/README.md`:**
   - Add a row to the Specs table: `| N | [NN-name.md](prs/NN-name.md) | one line | open |`
   - Rewrite "Current state" where this PR changed it, and its "Last updated" line
   - Open items: add what this PR leaves open, remove what it closed
5. **Update `README.md`** if commands, folders or status changed.
6. **After the PR opens,** put its link in the spec header and commit.
7. **After Ori merges,** set Status to `merged, D Month YYYY` in the spec and in the index (in the next PR).

## Template

```markdown
# Spec NN: Title in plain words

- **PR:** https://github.com/OriChaiMatan/kol-ham-model/pull/N
- **Branch:** `type/short-name`
- **Date:** D Month YYYY
- **Status:** open

## Summary

Two to four sentences: what the PR does and why. Link the plan if it comes from one.

## What it adds

Files and features, grouped by area. One bullet per file or feature, file paths in backticks.

## How it works

The flow in steps, as someone who has to change it next would need it.

## Key decisions and why

- **The decision.** Why, and what was rejected.

## Verified

- Typecheck: pass / fail
- Unit tests: N passing
- Mock eval: N/N
- Real-model eval: N/N, or "not run" and why
- Anything checked by hand (browser, CLI)

## Known limits

What it does not do, what was not tested, what is waiting for someone.

## Lessons

What to remember next time: mistakes, surprises, rules that came out of this PR.
```

## Rules

- English, plain words, short sentences. Hebrew only for quoted phrases Noa says or hears.
- Dates in full: `6 December 2026`.
- Facts only: numbers from real runs, never estimated. If something was not checked, say "not checked".
- No real people's data, no `.env` values, no secrets.
- Keep it under about 150 lines. The diff holds the detail.
