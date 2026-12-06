## What and why

<!-- Two or three sentences. The full story goes in the spec. -->

Spec: `.claude/prs/NN-short-name.md`

## Checklist

- [ ] Spec written with `/pr-spec` in `.claude/prs/` (same sections as the others)
- [ ] Row added to the Specs table in `.claude/README.md`; Current state and Open items updated
- [ ] `docs/phase-0/` changed first if behavior changed, plus a scenario in `scenarios/`
- [ ] `npm run typecheck` passes
- [ ] `npm test` passes
- [ ] `npm run eval -- --mock` passes
- [ ] Prompts, planner or analysis changed: real-model eval run after Ori's OK, or marked "not run" in the spec
- [ ] `README.md` updated if commands or status changed
- [ ] No `.env`, no `data/`, no real people's data
