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
| `status` | `active` / `expired` / `deleted` (the person or an operator asked to delete it) / `retired` (no longer true or relevant, set by the analysis) |
| `updatedAt` | When the analysis last changed the item |
| `followUpAsks`, `followUpLastCallId` | How many calls asked the follow-up, and the last one |

## The four memory layers (from the idea document)

1. **Permanent:** family names, hobbies, life story, preferences, topics to avoid. No expiry.
2. **Temporary:** upcoming events, a passing pain, a topic to follow up. Default expiry 7 days (configurable per item).
3. **Current call:** what was said, what was asked, open topics. Lives only in the call's context (`CallState`) and is summarized at the end.
4. **Patterns:** per call, a short record (`CallSummary`): length, number of turns, mood (-2 to +2), engagement, topics. Trends are computed by comparing the person to themselves (`src/memory/trends.ts`).

## Rules

- Save only what the person said. Never guesses ("she sounded sad" is not a memory; mood goes into the call summary).
- An `avoid_topic` item is always passed to the model and the model is told not to raise it.
- **Update, don't accumulate.** The full analysis (slow path) sees the active items with short refs (`m1`, `m2`...) and returns `memoryUpdates`: `update` (same fact, changed: "the visit happened"), `retire` (no longer true), `follow_up_answered` (the person answered, so it is not asked again). A new candidate that contains an existing item of the same category (more detail) replaces it instead of being dropped.
- **Follow-ups:** asked in at most 2 calls, never in two calls in a row, never twice in one call. Answered → closed.
- **Forget** ("don't remember that"), on the fast path:
  - The model picks the matching items from the active list (`selectForget`, only on forget turns). If it fails or picks nothing, rules decide: content words only ("שלי", "זה", "אמרתי" are ignored); with two or more content words, at least two must match. "The son" never deletes "the daughter".
  - An empty request deletes nothing.
  - `avoid_topic` items are never deleted by a forget request: deleting one would let the agent raise that topic again. Only an operator lifts them.
  - Matching items are marked `deleted`, redacted from the call's transcript, and **saved at once** (a cut call does not bring them back).
  - The turn still gets the second risk check; nothing from it is saved to memory.
- `avoid_topic` items are never changed by the analysis either.
- No ID numbers, phone numbers of others, bank details, passwords. The engine filters them before saving.
- Health items are saved only as the person said them ("כואבת לי הברך"), never as a diagnosis.

- **Private requests** (23 December 2026): when the person asks Noa not to tell someone and the turn carries no health, safety or risk signal, the call summary keeps the request in `privateRequests` (the person's words, up to 120 characters). Noa does not promise secrecy, but the wish is still respected: any future report to the family must leave those parts of the call out. See "A request to keep something private" in `04-safety-matrix.md`.

## Storage

- V1 (now): a JSON file per person in `data/` (`JsonFileStore`). `data/` is in `.gitignore`.
- Later: Supabase, behind the same `MemoryStore` interface. No change to the engine.

## Open questions for Ori

- Consent: who approves saving, the person or a family member? What does the person hear at the start?
- How long do we keep call summaries?
