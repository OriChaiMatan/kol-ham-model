# Spec 05: The .claude folder and the spec-per-PR standard

- **PR:** https://github.com/OriChaiMatan/kol-ham-model/pull/5
- **Branch:** `chore/claude-folder-and-pr-spec`
- **Date:** 6 December 2026
- **Status:** open

## Summary

Every PR must now add a spec, and three things make that hold: a skill that writes it in one format, a GitHub check that fails a PR without it, and a PR template with a checklist. The Claude context moves from `docs/claude/` into `.claude/`, split into `prs/`, `plans/` and `skills/`, because Claude Code loads project skills only from `.claude/skills/`. No engine code changes.

## What it adds

**Folder layout**
- `docs/claude/README.md` → `.claude/README.md` (index, current state, open items), now with a folder map.
- `docs/claude/0N-*.md` → `.claude/prs/` (specs 01 to 04).
- `docs/claude/plan-model-improvements.md` → `.claude/plans/model-improvements.md`.
- All moves with `git mv`, so file history is kept. Spec 04 and its index row marked merged. Links fixed in the index, specs 02 to 04, the plan, `README.md` and `CLAUDE.md`.
- `.gitignore`: `.claude/settings.local.json` (personal Claude Code settings).

**The standard**
- `.claude/skills/pr-spec/SKILL.md`: the `/pr-spec` skill. It finds the next number, gathers the facts from git and the check results, writes the spec from a fixed template, adds the index row, and updates Current state and Open items.
- `.github/workflows/pr-spec.yml`: on every PR to `main`, fails unless the PR adds or changes `.claude/prs/NN-name.md`, and that file has all seven sections.
- `.github/pull_request_template.md`: what and why, a spec link, and a checklist (spec, index, phase-0 docs, typecheck, tests, mock eval, real eval, README, no secrets or real data).
- `CLAUDE.md`: points to `.claude/` and to `/pr-spec`.

## How it works

1. Work on a branch as before.
2. Before opening the PR, run `/pr-spec`. Claude reads the diff, commits and check results, writes `.claude/prs/NN-name.md`, and updates the index.
3. The PR body comes from the template.
4. GitHub runs `pr-spec`: `git diff --name-only base...head -- .claude/prs/` must list a file named `NN-name.md`, and that file must contain the seven section headings.
5. After the PR opens, `/pr-spec` fills in the PR link.

## Key decisions and why

- **`.claude/` instead of `docs/claude/`.** Skills must live in `.claude/skills/`. Keeping specs, plans and skills under one folder gives Claude one place to look.
- **Spec number ≠ PR number.** The spec number counts specs. The header carries the real PR link.
- **The check also looks for the seven sections.** A file with the right name but no content would pass a name-only check.
- **No escape label.** Every PR gets a spec, even a small one. A short spec is fine.
- **Not a required check yet.** A workflow only blocks a merge once it is set as a required status check in branch protection. That is a GitHub settings change and waits for Ori's yes, after the check has run once.

## Verified

- Typecheck: pass
- Unit tests: 143 passing
- Mock eval: 84/84
- Real-model eval: not run (no engine or prompt change)
- The workflow's script, run locally in bash on three cases: this branch passes; a PR with no spec fails; a spec missing sections fails, naming each one
- Not yet run on GitHub itself: it runs for the first time on this PR
- All five specs have the seven sections

## Known limits

- The check does not block merging until `pr-spec` is added as a required status check (Ori's call).
- The check verifies that a spec exists and has the sections, not that it is accurate or current.

## Lessons

- Claude Code finds project skills only in `.claude/skills/<name>/SKILL.md`; plan the folder around that.
- A rule written only in `CLAUDE.md` holds while Claude remembers it. A check on GitHub holds for everyone who opens a PR.
