# Spec 03: Chat window in the browser

- **PR:** https://github.com/OriChaiMatan/kol-ham-model/pull/3
- **Branch:** `feat/web-chat`
- **Date:** 6 December 2026
- **Status:** open

## Summary

`npm run chat:web` opens the chat in a local browser window instead of the terminal. It runs the same engine as `npm run chat`. The window is Hebrew RTL, with a Messenger-style design in white and blue.

This PR also moves the PR history into `docs/claude/` (moved to `.claude/` in PR #5).

## What it adds

- `src/web/server.ts`: a local server on Node `http`, with no new dependencies.
- `src/web/index.html`: one page with no build step.
- `package.json`: the `chat:web` script.
- `docs/claude/` (now `.claude/`, PR #5): `README.md` is the index, current state and open items, plus one spec per PR.

## How it works

### Server (`src/web/server.ts`)

- Listens on `127.0.0.1:4321` only. The port can be changed with `KOLHAM_WEB_PORT`.
- Opens the browser itself (`open`, `xdg-open` or `explorer`), unless run with `--no-open`.
- One engine and one call at a time. Requests run through a promise queue (`serial`), so two turns never overlap on the engine.
- Ctrl+C runs `endCall` before exit, so the call's memory and summary are saved.

| Endpoint | Does |
|---|---|
| `GET /` | the page |
| `GET /api/personas` | persona ids from `personas/` |
| `POST /api/start {person, mock}` | ends any open call, builds a new engine (`makeLLM(mock)`), `startCall`, and returns the opening turn and memory |
| `POST /api/say {text}` | `personSays`. Returns the turn without its background promise, plus `ended` |
| `GET /api/background` | awaits the last turn's slow path. Returns it with the updated memory |
| `POST /api/end` | `endCall("manual")`. Returns the summary |

### Page (`src/web/index.html`)

- **RTL:**
  - `<html lang="he" dir="rtl">`.
  - `unicode-bidi: plaintext` on messages and the input, so mixed Hebrew, English and numbers render correctly.
  - Engine labels (states, intents, latency) sit in `.ltr` isolated spans.
- **Layout:**
  - The person's bubbles are on the right, in a blue gradient. Noa's are on the left, in light gray.
  - The side panel (pale blue) shows the engine analysis for the last turn, then the slow path when it lands, then the active memory list.
  - Under 860px wide, the layout stacks.
- **Risk colors** are kept apart from the theme: green, amber, orange and red for levels 0 to 3.
- **Keys:** Enter sends, Shift+Enter adds a new line.
- **Header controls:** a persona picker (default `rachel`) and a "mock model" checkbox.

## Key decisions and why

- **A browser page, not Electron.** Lighter to build and keep, and it can grow into the operator view later.
- **Local only, single user.** It is a dev tool, not a service.
- **No framework, no build.** One HTML file is enough at this stage.
- **One context folder (`docs/claude/`, now `.claude/`) with a spec per PR,** instead of one long history file. Each spec can hold enough detail (file map, endpoints, lessons) without the index growing.

## Verified

- In the browser with the mock model:
  - mixed Hebrew with "iPhone" and "10:00" renders correctly;
  - memory added by the slow path shows in the panel;
  - an emergency turn shows the scripted reply and the L3 alert;
  - ending the call saves the summary.
- `npm run typecheck` passes.
- `npm test` passes (24/24).
- `npm run eval -- --mock` passes (48/48).

## Known limits

- Not checked turn by turn against the real model in the window. It uses the same engine as `npm run chat`, which is.
- If the page is reloaded mid-call, the open call stays on the server until the next "new call" or Ctrl+C.

## Lessons

- While Claude tested the page, a click in the same tab (by Ori or by a tab mix-up) started a call against the **real model** even though "mock" had been ticked. One opening reply was billed. When testing, check the model line in the first system message (`מודל: mock`) before sending turns.
