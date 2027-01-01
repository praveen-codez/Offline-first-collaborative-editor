# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# Variorum, an offline-first collaborative editor

A website where up to 10 people edit one rich-text document, online or offline. Edits that fit together merge silently. When people changed the same words without seeing each other's change, everyone sees each version with its author, and only the document's owner and co-owners can pick one.

Claude writes all of the code, including `server/` and the clash finder. Build one milestone from `SPEC.md` section 9 at a time, run its checks, show the output, then stop for review.

Read `SPEC.md` before designing or changing anything. It says what to build.

`reference/` is a tested prototype of the hard parts. It is the source of truth for behaviour, except where `SPEC.md` says the prototype was wrong: port it, do not reinvent it. Keep the behaviour identical, but write the port as readable TypeScript. Run it with `cd reference && npm install && npm test`.

## Current state
Every push to `main` deploys to https://offline-editor.praveencodez.workers.dev, so the live site normally runs what is on GitHub's `main`. Run `git fetch` first: others push there too. The tour is at `/demo`, and the ten people at `/demo#ten`. M1 to M6 (`SPEC.md` section 9) and the features in sections 6.7 to 6.18 are built.

- Share links, suggesters, the public page (6.16), merging by file (6.17), and notices, Contributions and opinions (6.18) have no browser test yet.
- `core/comments.ts` (comments and tasks) has unit tests, but nothing uses it yet, and `SPEC.md` section 1 leaves comments out. Ask before connecting it.
- The secret `ADMIN_KEY` (README) was not set on the live site on 31 December 2026. Without it, nobody can read reports about public pages or take one down.
- Google sign-in shows only once its two secrets are set (README); on the live site they are. Passwords need no secrets and always show.
- Not tested: real phones, Safari and Firefox.
- Documents made before M4 have random IDs, so nobody can own them.

## Commands
From the root, after `npm install`:
- `npm test`: unit tests, then `rounds`, `fuzz` and `speed`. One file: `npx vitest run tests/sync.test.ts`, or one test: add `-t "part of its name"`
- `npm run check`: types, for the app and then the server
- `npm run dev`: the site with live reload. Run `npx wrangler dev` beside it, as Vite passes `/ws`, `/api`, `/auth` and `/p/` to port 8787. Wrangler serves `dist/`, so build once first.
- `npm run test:clashes`: only the `rounds`, `fuzz` and `speed` part of `npm test`.
- `npm run test:server`: the server alone, including restarts and failed writes
- `npm run test:bots`: 10 messy people on a local server. After a build, `node tests/server/bots.ts <seconds> <seed>` changes the run. Never point it at Cloudflare: it would use up the free daily limits.
- `node tests/server/storm.ts [seconds] [seed]`: harsher bots (lag, dead connections, crashes) compared with a separate model. Local server only, and only when asked: it is long.
- `npm run test:browser`: two windows and a server restart in a real browser. `npm run test:offline`: offline use, reloads, tabs and `?device=`. Set `CHROME` to use one other than Edge (Windows) or Chrome.
- `npm run test:clash`: the offline "6 and 7" story in three browsers.
- `npm run test:pick`: owner picks, locked words, matching edits and key backup.
- `npm run test:rich`: formatting, lists, links, pictures, safe pasting, and merging formatted text offline.
- `npm run test:writing`: spelling and grammar in browsers with the real engine, also offline.
- `npm run test:access`: roles, grants and refused changes against the server itself, with a stand-in for Google.
- `npm run test:auth`: accounts, sessions, recovery and Google against the server itself. The rules alone are unit tests in `tests/auth/`.
- `npm run test:account`: the Sign in and Account windows in browsers.
- `npm run test:ownership`: what only an owner can do, and rooms from before the accounts were written again, against the server itself.
- `npm run test:headers`: the security headers are sent, and the policy stops nothing the site does.
- `npm run test:people`: roles and Google sign-in in browsers.
- `npm run test:branches`: branches against the server itself, then in browsers.
- `npm run test:map`: the map of the branches, the ways between them, the owner's rules there, and that the movements leave nothing behind.
- `npm run test:merge`: merging a branch in browsers, with clashes settled in the preview.
- `npm run test:requests`: merge requests and Protect main, against the server and then in browsers.
- `npm run test:commits`: committing, comparing and restoring, also offline.
- `npm run test:review`: the owner's Review in browsers: marks, keeping, undoing, messages to editors.
- `npm run test:look`: both themes on a computer and a phone, and whether all text can be read.
- `npm run test:demo`: the tour's ten people, their "nothing lost" check, the branch story, and opening it offline. `node tests/browser/demo.ts - <folder>` saves screenshots.
- `node tests/browser/ten.ts [folder] [port]`: ten real browsers typing with real keys, on good and bad networks. It has no npm script, so build first.
- `npm run test:update`: how open pages move to a new version of the app.
- `node tests/clashes/rounds.ts <runs> <seed>` and `node tests/clashes/fuzz.ts <runs> <seed>`: longer or repeated clash runs. Add `branches` to put people on branches instead of offline. Counts can move by one or two for the same seed, because client IDs are random.
- `npm run test:deployed`: a short check of the public site. Needs the network; it uses a few requests of the free daily allowance.
- `npm run backup`: the last build on this laptop, with no internet, as a fallback for the finale.
- `npm start`: the built site and server on `localhost`. `npm run deploy`: checks, then deploys to Cloudflare.
- A push to `main` also deploys: Cloudflare's Workers Builds runs `npm run check && npm test && npm run build`, then `npx wrangler deploy`. So never push half-done work to `main`.

To save screenshots, add a folder: `npm run test:look -- <folder>`. This works for `account`, `branches`, `commits`, `look`, `map`, `merge`, `people`, `requests` and `review`.

The test servers read an empty file in place of `.dev.vars`, so they behave the same whether or not this computer has the Google secrets.

The local tests use separate ports, so after one `npx vite build` their files in `tests/server/` and `tests/browser/` can run side by side. `storm.ts` and `test:access` share one and must not overlap (8811; the third argument of `storm.ts` sets another).

From `reference/`:
- `npm test`: cases, rounds, fuzz and speed
- `node tests/cases.mjs`: all named cases. There is no filter for a single case.
- `node tests/rounds.mjs <runs> <seed>` and `node tests/fuzz.mjs <runs> <seed>`: reuse a seed to repeat a failure
- `npm run server`, then in another terminal `npm run test:browser`. Set `CHROME` to a browser path if Playwright has none.
- `node tests/restart.mjs write`, restart the server, then the same with `read`.

## How the parts connect

### The text, its notes and clashes
- One `Y.Doc` holds everything shared: `text`, plus `notes`, an add-only map saying who made each edit and what they had seen. The maps `commits`, `meta` (the owner's public key) and `opinions` (which version of a clash people prefer) are optional: they settle nothing and grant nothing.
- `Recorder` watches local changes and writes the notes. `SyncClient` calls `closeNote()` before it sends or applies anything.
- `PresenceClient` shares cursors and unsent letters over the same socket. Others see those letters only as a drawing (`web/cursors.ts`) until the real change arrives with its note. The server passes presence on and never stores it.
- Formatting is `Y.Text` attributes; a line's look (heading, list) sits on its line break and a picture is one U+FFFC character. The finder and history therefore still see plain characters. `web/rich.ts` binds the editor to the text and replaces `ySync`.
- `findClashes` works out clashes from the document alone. It receives `canSettle` from `OwnerPolicy`, which checks pick signatures, so the finder knows nothing about owners.
- A pick is an ordinary text change plus a signed note, so it syncs like any other edit.
- The document ID is a hash of the owner's public key, so any device can check a pick offline.
- A co-owner's pick carries a grant: owner key signs the room's key, the room signs the device's key. Once a document was given away (`keyRetired`), the owner key itself is no proof any more: the server refuses claims with it, and `holdsPick` in `core/changes.ts` counts its picks too, and the page stops using it.
- Review (`core/review.ts`, `web/review.ts`) is worked out from the text, its notes and what this device has kept in `reviewed:<place>`. It has to leave out exactly the characters of open clashes (`charactersOf`), or a change could be in neither place. `web/marks.ts` draws in the text only while the folder is open, as most browser tests read the text from the page.
- Commits (`core/commits.ts`) are Yjs snapshots in the add-only map `commits`, written with origin `NOTE`. Restoring is an ordinary edit through `editText` in `web/rich.ts`: with no origin, `isTidying` could take it for clean-up and it would get no note.
- A document has no stored title: `core/title.ts` takes the first line with words, for the bar and the browser tab. An open clash there shows every version.
- Changes brought in from a file have the origin `HANDED`: not the person's own typing, still to be sent.
- `web/main.ts` starts things in a fixed order (`SPEC.md` section 7): tab lock, stored text, `recover()`, owner key, editor, then connect. Another order loses notes or shows false clashes.

### Branches and merging
- A branch is its own `Y.Doc`, copied by the server from another one (`server/text.ts`, `server/branches.ts`). One room holds them all and shares the roles. Notes made on a branch carry `branch`, and two edits from different branches can clash even if both were online.
- Merging happens on the page of the branch that changes. `MergePreview` (`core/merge.ts`) tries it in a separate document, and applies the outcome with origin `MERGE` in one step. Picks made there carry a branch name used only once, so an edit typed at that very moment clashes instead of mixing.
- The branch graph is worked out from the commits in the open document (`core/graph.ts`) and drawn beside the commit list (`web/graph.ts`). `web/branch-story.ts` is a lesson of the tour; it must keep using the app's own `MergePreview` and `Recorder`.
- `mayEdit` in `server/room.ts` is the one place that decides who may change a branch: "Protect main", deleted documents, changes that wait for the owner, and suggesters, who may change only branches they made. Refused edits to main become a proposal, like those of someone who lost access. A branch is marked merged only after the server has checked that its parent holds everything on it.

### The server: rooms, roles and accounts
- The room writes a change to SQLite before applying it or answering `saved`. It can sleep at any time, so its constructor rebuilds everything from storage.
- `core/roles.ts` is one table of roles and rights; ask it with `may(role, right)` and never compare role names to decide what is allowed. `core/room-messages.ts` holds every message between a page and a room; a new request needs a line in `PARTS`, or it is ignored. `server/room.ts` enforces the roles for every message, using `server/access/`; `web/access.ts` only shows it. `access.ts` there joins the rules, the people, the refused changes and the activity log, which know nothing of each other. The room writes a line to the log after a request has changed something, never before. One `Identity` object holds all accounts and sessions, and the Worker tells a room who is connecting.
- Changes from someone who lost the right to edit wait in the room's `refused` until the owner decides.
- `server/auth/`: `accounts.ts` has every rule about accounts and knows neither HTTP nor Cloudflare, `routes.ts` only turns requests into calls of it, and `identity.ts` runs both. Whether someone is a guest is a column, never worked out. An email address someone typed is not proven: show it to nobody but them, never match an invitation to it, and never join accounts by it. Password accounts have no proven email, so show `email ?? username`. The room ties an invitation to the account that has the username or Google address (`accountFor`, then `inviteAccount` in `server/access/members.ts`), because usernames can change. Only an address that no account has yet waits as a name, and matches `handlesOf` in `core/roles.ts`. The room refuses one for a username nobody has, or whoever took that name first would get it.
- A room tells `Identity` who owns its document and who was invited (`report` in `server/room.ts`), for "Shared with me" and account deletion. The room stays the authority: `eraseFor` checks the owners again.
- Ending a session closes the documents it has open (`endSession` in `server/room.ts`). A connection marked `over` may still send, so use `this.sockets` in the room, never `getWebSockets()`.
- The page and the room check the title typed to delete a document with `isTitleOf` in `core/title.ts`, against main's text. Delete is therefore only offered on main.
- A deleted document is the role `gone` for everyone but its owner, worked out in `DocumentAccess.roleOf` from `server/access/lifetime.ts`. Erasing it deletes the room's whole storage, then `load()` in `server/room.ts` reads everything again: the parts in memory would still point at the old tables. `ctx.abort()` did not work for this in local runs.
- A public page is made by `pageOf` in `core/publish.ts` on the page and in the room, so both must stay the same function. `/p/` is listed in `wrangler.jsonc`, the dev proxy and `navigateFallbackDenylist`, or people with the app installed would get the editor.

### The page
- Layout: from 58rem on, `body` is one window and only `.desk` scrolls; below that the whole page scrolls and there are no menus. Menus are `popover`s. Review, Commits and History are `<details name="folder">`, of which one is open at a time: buttons at the right edge with the open one as a panel, and on small screens, by CSS alone, a sheet at the bottom. Icons of the bar are CSS masks, so the buttons hold only text.
- `web/auth/`: `session.ts` asks the server, `sign-in.ts` and `account.ts` are the two windows, and `forms.ts` is what their forms share. Everything that needs somebody to sign in opens the one window with `openSignIn` in `web/main.ts`. Recovery codes are shown once and stored nowhere on the page.
- `web/home.ts` is the opening page. It says what the app is; whatever explains a feature belongs in the tour. The tour (`demo.html`, `web/demo.ts`) runs in an `iframe` in the window `#tour`, because it has editors and element IDs of its own. A lesson starts when it is first opened. `web/recent.ts` is the list of recent documents, with the first words of each, which `web/main.ts` stores a second after the last change.
- `web/open-file.ts` opens `.txt`, `.md`, `.html` and `.docx` files; Markdown goes through `core/markdown.ts`, Word through `web/read-docx.ts`, and all but plain text through `readHtml`, as a paste does.
- `web/menus.ts` makes the entries each time a menu opens, and calls what the toolbar (`Toolbar`) and the buttons of the page already do. It gives the focus back to the text before an entry acts. An entry with `more` has a menu beside it.
- Choosing in a drop-down of the toolbar gives the keyboard back to the drop-down. `choice` in `web/toolbar.ts` sends it on to the text at once, or the next letter would choose again.
- `web/bell.ts` is the notification bell. It only shows what `warnAccount` in `web/main.ts` got from the server, so a new kind of notification goes into `Alerts` first.
- `web/saved.ts` says where the text is. Every line there is asked from the browser or the connection; do not add one that nobody checked.
- The writing check: `core/writing.ts` decides what is checked and shown, `web/writing-engine.ts` alone touches `harper.js`, `web/writing-worker.ts` runs it, `web/writing.ts` fetches, starts and stops it. Harper's own `WorkerLinter` starts from a `blob:` address, which the security headers refuse. The engine is not precached: the page puts it into the `writing-engine` cache, which a route in `vite.config.ts` serves. A correction goes through `replaceAsOneStep` in `web/rich.ts`, so it gets a note and is one undo step.
- Clash cards (`web/clash-box.ts`) are widgets that must keep their input while versions come and go: `updateDOM` replaces only the cards. A decoration that touches an open clash and changes later draws its box again and loses a half typed answer, so the glow after a pick is taken off there.
- An editor draws only the lines near the screen. A test that reads a long one has to scroll to it first.
- `web/ledger.ts` is the tour's independent record of every edit. It must not rely on the notes it checks.
- `vite.config.ts` writes the Content-Security-Policy into `dist/_headers`, with the hashes of the `<script>`s in the built pages. It applies only to the built site, not to `npm run dev`: a file from another site, an `onclick=` in the HTML or an inline script with attributes works there and is then refused. Run `test:headers` after adding anything like that.

### Movement
- `web/ink.ts` draws the brush and the eraser for a change of theme on a canvas above the live page, and `web/theme.ts` decides when. `web/badge.ts` is the large "offline" in the bar; it repeats `#status`, which stays for screen readers and tests. `web/install.ts` offers to install the site, only where the browser lets a page do that; the manifest is in `vite.config.ts` and its icons in `public/`. `web/headline.ts` plays the headline of the opening page, and `web/motion.ts` the rest that CSS cannot do alone.
- Each branch is a page of its own, so going to another one loads again. `web/travel.ts` draws the first half before that and keeps the picture in `sessionStorage` (`trip`); the script at the start of the body in `index.html` draws it again before anything else, and `arrive()` ends it once the text is there (`land` in `web/main.ts`). Change all three together. `web/paper.ts` makes the pictures of pages; its `drawRow` is written a second time in `index.html`.
- The Merge window (`web/merge.ts`) lies where `onThePage` of `web/travel.ts` says, as the carried sheet has to end in the same place. `web/soak.ts` looks at the window before it closes and plays after the merge is done.
- `web/branch-map.ts` draws a line to where each card of the list really is, so whatever changes the height of a card has to end in `draw()` of `web/branches.ts`. The text of another branch comes only through `web/branch-text.ts`, which knows which answer belongs to which question.
- Never put a `rotate` or `scale` on something that contains an editor people type in, while it opens: CodeMirror measures lines through it, and the cursor then goes to the wrong line. Move such things straight, and turn only what lies beside or below them.

## Rules that are easy to break
1. Text never leaves the browser without its note. Call `closeNote()` before sending, before applying remote changes, and before the online state changes.
2. Every `Y.Doc` is created with `gc: false`, including on the server.
3. Never use clock time to order edits or choose a winner.
4. The server never merges by rule, detects clashes or picks versions. It stores, forwards, and refuses what a role does not allow. Never rely on the page for a rule about roles.
5. The clash list is derived, never stored or sent.
6. Only a valid pick by the owner or a co-owner closes a clash, unless every version ends up the same as the text. Keep that decision in `core/policy.ts` alone.
7. `core/` imports nothing from the DOM, the network or Cloudflare.
8. Someone who may not read gets no text, presence or names, in any message.
9. Text, names and formatting come from other people: use `textContent`, never `innerHTML`, and read attributes only through `core/format.ts`.
10. Sizes are in `rem`, so that the one size on `:root` (`web/styles/base.css`) scales the whole site on wide screens. Only hairlines, outlines and shadows are in pixels.
11. Colours live only in `web/styles/tokens.css`, once for each theme. Everything else uses their names, so that both themes work.

## Working here
- Port the matching tests from `reference/tests/` before porting a module.
- A clash-finder change needs `cases`, `rounds` and `fuzz` to pass. Never edit an expected result to make a test pass; ask instead.
- Node runs the scripts and tests as TypeScript directly, with no build. Import with the `.ts` ending, and use no enums, namespaces or constructor parameter properties.
- Pin exact dependency versions, keep a single copy of `yjs`, and list every library in the README table: the hackathon requires it.
- Do not add y-websocket, y-partyserver, a rich-text engine, other ways to sign in or a database service without asking.
- Ask before deciding anything listed in `SPEC.md` section 10.
- A document is private once it is claimed. `join` in `tests/browser/page.ts` and `claim` in `tests/server/visitor.ts` therefore make an account and then let everybody edit. Tests about who may open something use `signUp` and `own` instead.
- A new Durable Object class must also be exported from `tests/server/old-room.ts` and `tests/server/failing-room.ts`, which take the place of `server/worker.ts` in `test:ownership` and `test:server`. Without it their server does not start.
- When reporting a milestone as done, show the output of its checks.

## Commits
- When a task is finished and tests pass, commit it with the smart-commit
  skill without asking me. Don't push unless I ask.
- Never add Co-Authored-By, "Generated with" or Claude-Session lines.