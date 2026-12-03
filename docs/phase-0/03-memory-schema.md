# 03 - Memory Schema

*Phase 0. Status: draft v0, 3 December 2026. Implemented in `src/memory/` (Zod schemas in `src/types.ts`).*

We do not pass all past transcripts to the model. We keep structured items, and every item knows where it came from and when it expires.

---

## The memory item (`MemoryItem`)

| Field | Meaning |
|---|---|
| `id` | Unique id |
| `kind` | `permanent` / `temporary` / `pattern` |
| `category` | `family`, `health`, `hobby`, `routine`, `event`, `preference`, `avoid_topic`, `life_story`, `other` |
| `text` | The fact, in one short Hebrew sentence ("הנכדה מאיה מגיעה ביום שלישי") |
| `followUp` | Optional: what to ask next time ("איך היה הביקור של מאיה?") |
| `sourceCallId` | The call it came from |
| `createdAt` | When it was saved |
| `expiresAt` | For `temporary` only. After this date the item no longer reaches the model |
| `confidence` | 0 to 1. Below 0.6 it is not saved |
| `status` | `active` / `expired` / `deleted` (the person or an operator asked to delete it) |

## The four memory layers (from the idea document)

1. **Permanent:** family names, hobbies, life story, preferences, topics to avoid. No expiry.
2. **Temporary:** upcoming events, a passing pain, a topic to follow up. Default expiry 7 days (configurable per item).
3. **Current call:** what was said, what was asked, open topics. Lives only in the call's context (`CallState`) and is summarized at the end.
4. **Patterns:** per call, a short record (`CallSummary`): length, number of turns, mood (-2 to +2), engagement, topics. Trends are computed by comparing the person to themselves (`src/memory/trends.ts`).

## Rules

- Save only what the person said. Never guesses ("she sounded sad" is not a memory; mood goes into the call summary).
- An `avoid_topic` item is always passed to the model and the model is told not to raise it.
- The person can say "don't remember that" → the item is marked `deleted`.
- No ID numbers, phone numbers of others, bank details, passwords. The engine filters them before saving.
- Health items are saved only as the person said them ("כואבת לי הברך"), never as a diagnosis.

## Storage

- V1 (now): a JSON file per person in `data/` (`JsonFileStore`). `data/` is in `.gitignore`.
- Later: Supabase, behind the same `MemoryStore` interface. No change to the engine.

## Open questions for Ori

- Consent: who approves saving, the person or a family member? What does the person hear at the start?
- How long do we keep call summaries?
