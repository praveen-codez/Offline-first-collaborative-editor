# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# Offline-first collaborative editor

A website where up to 10 people edit one plain-text document, online or offline. Edits that fit together merge silently. When people changed the same words without seeing each other's change, everyone sees each version with its author, and only the document's owner can pick one.

Claude writes all of the code, including `server/` and the clash finder. Build one milestone from `SPEC.md` section 9 at a time, run its checks, show the output, then stop for review.

Read `SPEC.md` before designing or changing anything. It says what to build.

`reference/` is a tested prototype of the hard parts. It is the source of truth for behaviour: port it, do not reinvent it. Keep the behaviour identical, but write the port as readable TypeScript. Run it with `cd reference && npm install && npm test`.

## Current state
M1 is in progress. `core/doc`, `core/protocol`, `core/recorder`, `web/sync` and `web/editor` are ported. `server/room.ts` is not written yet, so the browser test borrows the prototype's server.

## Commands
From the root:
- `npm test`, or one file: `npx vitest run tests/sync.test.ts`, or one test: add `-t "part of its name"`
- `npm run check`: types
- `npm run test:browser`: builds the site, then drives a real browser against a local server. Until `server/room.ts` exists, set `SERVER_ENTRY=reference/server/room.mjs`. Set `CHROME` to use a browser other than Edge (Windows) or Chrome.

From `reference/`:
- `npm test`: cases, rounds, fuzz and speed
- `node tests/cases.mjs`: all named cases. There is no filter for a single case.
- `node tests/rounds.mjs <runs> <seed>` and `node tests/fuzz.mjs <runs> <seed>`: reuse a seed to repeat a failure
- `npm run server`, then in another terminal `npm run test:browser`. Set `CHROME` to a browser path if Playwright has none.
- `node tests/restart.mjs write`, restart the server, then the same with `read`.

## How the parts connect
- One `Y.Doc` holds everything shared: `text`, plus `notes`, an add-only map saying who made each edit and what they had seen.
- `Recorder` watches local changes and writes the notes. `SyncClient` calls `closeNote()` before it sends or applies anything.
- `findClashes` works out clashes from the document alone. It receives `canSettle` from `OwnerPolicy`, which checks pick signatures, so the finder knows nothing about owners.
- A pick is an ordinary text change plus a signed note, so it syncs like any other edit.
- The document ID is a hash of the owner's public key, so any device can check a pick offline.
- The server and browser share only `core/protocol` and never exchange clash data.

## Rules that are easy to break
1. Text never leaves the browser without its note. Call `closeNote()` before sending, before applying remote changes, and before the online state changes.
2. Every `Y.Doc` is created with `gc: false`, including on the server.
3. Never use clock time to order edits or choose a winner.
4. The server never merges by rule, detects clashes or picks versions. It stores and forwards.
5. The clash list is derived, never stored or sent.
6. Only a valid owner pick closes a clash. Keep that decision in `core/policy.ts` alone.
7. `core/` imports nothing from the DOM, the network or Cloudflare.
8. Text and names come from other people: use `textContent`, never `innerHTML`.

## Working here
- Port the matching tests from `reference/tests/` before porting a module.
- A clash-finder change needs `cases`, `rounds` and `fuzz` to pass. Never edit an expected result to make a test pass; ask instead.
- Do not add y-websocket, y-partyserver, a rich-text editor, logins or a database without asking.
- Ask before deciding anything listed in `SPEC.md` section 10.
- When reporting a milestone as done, show the output of its checks.

## Commits
- When a task is finished and tests pass, commit it with the smart-commit
  skill without asking me. Don't push unless I ask.
- Never add Co-Authored-By, "Generated with" or Claude-Session lines.