# 02 - Conversation Map

*Phase 0. Status: draft v0, 3 December 2026. Implemented in `src/engine/machine.ts` (XState).*

Principle: the model handles the language, the system handles the process. The model never decides which state we are in. It reports what it understood (the analysis), and the state machine decides.

---

## States

| State | Goal | Leaves when |
|---|---|---|
| `OPENING` | Personal greeting, check this is a good time | Person is available → `CHECK_IN`. Not a good time → `CLOSING` |
| `CHECK_IN` | How are you today. Follow up on open items from memory (the knee, the granddaughter's visit) | After 1 to 3 turns, or when the person opens a topic → `OPEN_CONVERSATION` |
| `OPEN_CONVERSATION` | Natural conversation by interests and context | A meaningful topic comes up → `DEEPENING`. Long enough or person wants to end → `CLOSING` |
| `DEEPENING` | Go deeper into a meaningful topic, connect to memories | Topic exhausted → `OPEN_CONVERSATION`. Time → `CLOSING` |
| `CLOSING` | Warm goodbye, create continuity ("I'll ask you tomorrow how the visit went") | Goodbye said → `ENDED` |
| `SUPPORT` | Risk level 1 or 2: slow down, listen, take interest gently. Level 2 also raises an alert to a human | Mood steadies → back to `OPEN_CONVERSATION`. Level 3 → `EMERGENCY` |
| `EMERGENCY` | Risk level 3: the emergency flow (`04-safety-matrix.md`). Alert, then the scripted "do you need help now?". Scripted lines only. The model does not improvise | The person answers yes, no, or is silent (a second unclear answer counts as yes) → scripted close → `ENDED`. Or a human operator hangs up |
| `ENDED` | Final. Post-call processing runs (memory, summary, trends) | - |

## Global transitions (from any state)

- Safety Engine returns level 3 → `EMERGENCY` (overrides everything).
- Safety Engine returns level 1 or 2 → `SUPPORT` (unless already in `EMERGENCY`). At level 2 the "team will call" goal wins over any question the person asked in the same turn.
- The person asks to end → `CLOSING` (unless in `EMERGENCY`).
- Turn limit reached (`MAX_TURNS`, default 30) → `CLOSING`.

## The 7 steps of every turn

Implemented in `src/engine/conversation.ts`, split into a fast path (the person waits) and a slow path (after the reply). Step 1 is split: a small "route" call (intent, risk, mood) on the fast path, and the full analysis with memory candidates on the slow path. If the slow path finds higher risk, it raises the alert at once and the level carries into the next turn.

1. **Understand:** the LLM returns a structured analysis (intent, mood, topics, risk signals, memory candidates), validated with Zod.
2. **Where are we:** the current state from the machine.
3. **Memory:** pull the relevant items for the person (permanent, temporary not yet expired, follow-ups).
4. **Safety:** deterministic rules + the LLM's suggestion → final risk level. The engine decides, not the model.
5. **Next goal:** the machine transitions, and the planner sets the goal of the reply for the new state.
6. **Phrase:** the LLM writes the reply in Hebrew for that goal, with identity + memory.
7. **Validate:** length, forbidden phrases, AI claim, medical advice. If it fails → a safe fallback reply.

## Open questions for Ori

- Ideal call length (draft: 5 to 10 minutes, 30 turns at most).
- In `SUPPORT` at level 1, do we stay in the call as usual, or end gently and schedule a follow-up call?
