# Spec 02: README update and PR history

- **PR:** https://github.com/OriChaiMatan/kol-ham-model/pull/2
- **Branch:** `docs/readme-and-pr-history`
- **Date:** 3 December 2026
- **Status:** merged, 3 December 2026

## Summary

This PR makes the repo self-explaining, for Ori and for every new Claude session.

## What it adds

- `README.md` (Hebrew), rewritten:
  - setup from a clone;
  - all commands;
  - the two-path architecture;
  - model config and the latency table;
  - how to work with the repo;
  - current status.
- `docs/PR-HISTORY.md`: the current state, open items, and one entry per PR. In PR #3 it became `docs/claude/`, and in PR #5 `.claude/`.
- `CLAUDE.md`:
  - read the history at session start;
  - every PR adds an entry;
  - never merge.

## How it works (the git workflow)

- `main` is protected:
  - a PR is required;
  - `enforce_admins` is on;
  - no force push and no deletion;
  - conversations must be resolved;
  - 0 approvals required, because GitHub doesn't let the author approve their own PR.
- Claude works on a branch, opens a PR, and **never merges**. Ori approves and merges.
- The repo is public, and Ori is the only collaborator.
- Commit attribution: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Key decisions and why

- **A history file for Claude.** Git log keeps *what* changed, not *why* or what is still open.
- **Written in English** (its main reader is Claude). The README stays in Hebrew.

## Verified

Docs only. `npm test` passes.

## Known limits

- Collaborator permissions are not set up. With 0 required approvals, a collaborator with write access could merge their own PR. Plan: a `CODEOWNERS` file with Ori as code owner, required code-owner review, and admin bypass for Ori. That changes GitHub settings, so it needs Ori's yes.

## Lessons

- This commit was first pushed to the PR #1 branch after #1 had already merged, so it never reached `main` and had to move to a new PR. **Before pushing, check that the PR is still open** (`gh pr view <n> --json state`). After a merge, branch again from `origin/main`.
