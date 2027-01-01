# Specification: offline-first collaborative editor

For coding agents. Written 25 December 2026 for HackAstra problem statement 2.1. The product follows it; `reference/` holds a tested prototype.

## 1. Goal and scope

**Must do**
- Open a document from a link and type. Making one needs an account. Guests, who only enter a name, can open those whose owner allows it.
- Keep working with no internet, including closing and reopening the page.
- Merge automatically after reconnecting. Every device ends with the same text.
- Show a clash as every version side by side with its author's name.
- Let only the owner, and co-owners they appoint, pick a version or type a new one. Others see "Waiting for the owner".
- Keep unpicked versions in a history view.
- Include a tour that simulates 10 people and proves that no text was lost.

- Show everyone's cursor and typing live. *(added 26 December 2026)*
- Rich text: fonts, sizes, colours, headings, lists, links, pictures and more. No tables. *(added 26 December 2026)*
- Accounts, with Google or a username and password (section 6.15). *(Google added 26 December 2026, passwords 30 December 2026)*
- Clear ownership, and roles that the server enforces (section 6.7). *(added 26 December 2026)*
- A designed interface with a light and a dark theme, under the name Variorum (section 6.13). *(added 29 December 2026)*
- Review for the owner and co-owners: what others added and removed, to keep or to undo (section 6.14). *(added 29 December 2026)*
- Share links, a public page, merging by file, suggestions, and small extras (sections 6.7 and 6.16 to 6.18). *(added 31 December 2026)*
- Spelling and grammar checking that runs on the device (section 6.19). *(added 1 January 2027)*
- Features like git's: commits, comparing and restoring (section 6.8), branches (section 6.9), merging (section 6.10), merge requests and Protect main (section 6.11), and a branch graph (section 6.12). *(added 29 December 2026)*

**Leave out:** sending emails, two-step codes, passkeys, deleting an account, comments, direct device-to-device sync, desktop app, majority voting. (Decided 31 December 2026: changes may be handed from one device to another as a file, which the person saves and opens. There is still no direct connection between devices.)

**Limits to design for:** 10 people per document, 10,000 words, 1,000 notes.

## 2. Decisions

| Decision | Status | Reason |
|---|---|---|
| Use existing engines, not our own | Decided | Merging and text input are solved problems |
| Only the owner and co-owners settle a clash; majority vote may come later | Decided | The project owner's choice; automatic tie-breaking was rejected |
| Website first | Default | The hackathon requires a public live link |
| The website can be installed as an app | Decided | The project owner's choice on 31 December 2026. It is the same site in a window of its own, not a separate desktop app |
| Rich text on CodeMirror 6, not a rich-text engine | Decided | The words stay ordinary characters, so clashes, locks and history keep working. The Yjs binding of a rich-text engine lost words in earlier tests |
| Yjs 13, not 14 | Default | The CodeMirror binding and all tests use 13 |
| Clash detection in the browser | Default | It must work offline |
| Own sync client | Default | y-websocket sends each change at once, which breaks rule 1 in section 4 |
| Cloudflare Durable Object per document | Default | Lasting storage on the free plan; one place per document |
| Google sign-in, username and password, and guests; no emails | Decided | Passwords added on 30 December 2026 for people without Google |
| One-time recovery codes for a forgotten password | Decided | The project owner's choice on 30 December 2026: sending emails needs a domain, and there is none |
| Sign-in and roles written again from scratch | Decided | The project owner's choice on 30 December 2026. Accounts and roles from before start empty, texts stay |
| Ownership proven by a signing key, linked to an account | Default | Any device can still check a pick offline, and the owner's other devices need no key file |
| Accounts in one Durable Object | Default | No extra database service |
| Git's features on top of Yjs, not git's own storage | Decided | Git merges by line and needs someone to run the merge; live typing and automatic offline merging have to stay |
| Two edits on different branches can clash even if both were made online | Decided | Nobody sees what is typed on another branch, so without this a merge would mix words silently |
| Text from someone who lost access goes to the owner | Decided | Nothing disappears silently, and nothing gets in without permission |
| Named Variorum | Decided | An edition that prints every version of a text beside who wrote it. The Worker keeps its first name, `offline-editor`: a new one would mean a new address and empty storage |
| Clashes are overlapping cards | Decided | The project owner's choice, instead of a box with columns |
| Plain CSS, with no interface or animation library | Decided | Fewer parts to load and keep up to date |
| New documents are private, and only accounts own documents | Decided | The project owner's choice on 30 December 2026. Before, anyone with the link could edit |
| It looks like a text editor, not like a page that sells one | Decided | The project owner's request after seeing the first redesign: menus, a sheet of paper, a bar that says where the text is |
| Calm enough for a text editor | Decided | The project owner's choice on 30 December 2026: a badge instead of a marigold bar, and no large logo with text in it on the opening page |
| The brush and the eraser between the themes | Decided | The project owner's request on 30 December 2026, after a day with a lamp in their place: the lamp was calm and dull |
| Changing branch and merging are shown as movements of paper | Decided | The project owner's request on 30 December 2026: a page that only loads again does not say what happened. Changed the same day: it is one movement on the page itself, with the real words, and not a second scene on top |
| It keeps the logo under the page, the colours and the movement | Decided | The project owner's request on 30 December 2026, after a version that was too plain: the structure of a text editor, with the lively parts inside it |
| The title is the first line of the text | Decided | A title of its own would be one more thing that can clash |
| Recent documents are kept in the browser only | Decided | The server need not know who opened what |
| The server lists invitations for each account | Decided | The project owner's request on 31 December 2026, for "Shared with me" and account deletion. Recent documents stay in the browser |
| Spelling and grammar with harper.js, on the device | Decided | The project owner's request on 1 January 2027. It works offline and sends no text anywhere. The engine is fetched in the background and runs only when asked |

"Default" means recommended and not yet confirmed. Follow it, but raise a problem if you find one.

**Versions used in the tests:** yjs 13.6.33, @codemirror/commands 6.11.2, @codemirror/search 6.7.3, @codemirror/state 6.7.6, @codemirror/view 6.44.5, y-codemirror.next 0.3.6, y-indexeddb 9.0.12, wrangler 4.177.0, Node 22. Pin yjs exactly and make sure only one copy is installed; two copies break it.

## 3. Structure

```
core/        pure logic, shared by the app, demo and tests
  doc.ts       createDoc, textOf, notesOf, noteKey, typedText
  recorder.ts  Recorder: closeNote, recover, pick
  history.ts   historyOf: every edit, in order, with typed and removed text
  branches.ts  branch IDs, names and addresses
  requests.ts  what a merge request is
  merge.ts     MergePreview: tries out a merge, then does it
  commits.ts   commits, comparing two of them, and restoring one
  graph.ts     the branch graph's layout
  clashes.ts   findClashes(doc, canSettle)
  policy.ts    OwnerPolicy: who may close a clash
  owner.ts     owner key, picks, claims and grants: signing and checking
  protocol.ts  message types, pack, unpack
  roles.ts     the table of roles and rights, and how a person gets a role
  room-messages.ts  what a page and a room say to each other, and reading requests safely
  changes.ts   looks inside a change: does it add anything, does it hold a co-owner's pick
  proposal.ts  what someone's refused change would do
  presence.ts  where a person is and what they have typed but not sent
  format.ts    kinds of formatting, and reading them safely
  export.ts    the document as a web page, Markdown or plain text
  markdown.ts  a Markdown file, read as HTML
  docx.ts      the document as a Word file, written without a library
  links.ts     share links and their addresses
  publish.ts   the public page and its version; handover.ts a copy as a file
  writing.ts   spelling and grammar: what is checked and which findings are shown
  opinions.ts  which version of a clash people prefer
web/
  editor.ts    CodeMirror and its parts
  rich.ts      connects the editor to the shared text, draws formatting, and the commands that change it
  toolbar.ts   formatting tools; clipboard.ts and pictures.ts bring formatted text and pictures in
  clash-box.ts locked words and the clash box; cursors.ts draws other people
  presence.ts  sends and receives presence
  sync.ts      SyncClient
  store.ts     IndexedDB, storage permission, owner key storage
  history.ts   history view; commits.ts the Commits panel and the Compare window; branches.ts the Branches window; branch-map.ts the map in it; branch-text.ts the text of another branch; merge.ts the Merge window; requests.ts merge requests
  graph.ts     draws the branch graph beside a list of commits
  auth/        session.ts who this browser is to the server; sign-in.ts the Sign in window; account.ts the Account window
  access.ts    what this person may do in this document
  people.ts    the People window; activity.ts its activity log; messages.ts the messages above the text, people asking to be let in and offline changes to decide on
  home.ts      the opening page; recent.ts its list of documents
  menus.ts     the menu bar and the list of shortcuts
  saved.ts     says where the text is
  tour.ts      the window with the tour in it, which is the page demo.html
  demo.ts      the tour's lessons: lesson-versions.ts, lesson-offline.ts, branch-demo.ts and ten-people.ts
  sim-window.ts  the small window of one simulated person
  theme.ts     light, dark or like the device; ink.ts the brush and the eraser between them
  badge.ts     the large word "offline" in the bar
  headline.ts  the headline of the opening page, changed by three people
  install.ts   offers to install the site as an app
  share-links.ts  the owner's share links; link-code.ts the code from an address; qr.ts a link as a QR code
  publish.ts   the Publish window; handover.ts saving and bringing in files of changes; contributions.ts who wrote how much
  replay.ts    plays the edits in order; who.ts "Who wrote this?"; away.ts what arrived while away; all use core/trace.ts
  suggest.ts   a combined wording for a clash, from the browser's own model; it never picks
  writing.ts   the writing check; writing-marks.ts its underlines and card; writing-engine.ts the one file that uses harper.js, run by writing-worker.ts
  travel.ts    the way from one branch to another; soak.ts what merging looks like; merge-line.ts the line of the Merge window; paper.ts pictures of pages
  overview.ts  marks beside the scrollbar
  motion.ts    movement that needs a script; the rest is in the style sheets
  branch-demo.ts  the lesson about a branch and a merge; branch-story.ts the same without a page
  simulation.ts  the 10 people and the simulated network, without a page, so tests can run it
  ledger.ts    the tour's separate record of every edit, and the "nothing lost" check
  dom.ts       small page helpers
  main.ts      start-up order (section 7)
server/
  worker.ts    the Worker entry
  room.ts      Room Durable Object: one document with all its branches
  text.ts      the stored text of one branch; branches.ts the list of branches; requests.ts merge requests
  access/      access.ts who may do what in that document: rules.ts, members.ts and refused.ts (changes that were not accepted);
               old-tables.ts for rooms from before the accounts were written again
  page.ts      Page Durable Object: one public page; pages.ts the /p/ addresses
  sql.ts       the part of the database the stores use
  auth/        identity.ts the Identity Durable Object; accounts.ts the rules about accounts and sessions; passwords.ts, codes.ts,
               limits.ts what they stand on; routes.ts requests; google.ts signing in with Google; browser.ts cookies and origins
scripts/
  backup.ts    runs the last build on a laptop, for the finale
tests/
```

Use TypeScript in strict mode, Vite and Vitest. No UI framework is needed.

```
CodeMirror <-> Y.Doc {text, notes} <-> IndexedDB
                 |  ^
      Recorder --+  +-- SyncClient <-> Room (SQLite) <-> other browsers
                 |
                 +-> findClashes -> clash box -> owner's pick -> Recorder.pick
```

## 4. Rules that must always hold

1. **Text and its note travel together.** If text arrives first, the next person's note cannot say they saw it, and a false clash appears. Shown by an earlier test.
2. **Close the open note** before applying a remote change, before producing any update to send, and before `isOnline()` changes value.
3. **`gc: false` everywhere.** Deleted text is needed for versions and history.
4. **Same document, same clashes.** `findClashes` is pure and gives the same result on every device.
5. **Judge an edit by what its author could see then,** not by what is known now. Breaking this silently dropped a version in an early prototype.
6. **A pick is atomic.** Its text change and its signed note go in one Yjs transaction.
7. **A client ID is never reused.** Let Yjs create a new one on every page load.
8. **`saved` is sent only after the change is written** to the room's SQLite.

## 5. Data

One `Y.Doc` per document:
- `getText('text')`: the document.
  Formatting is stored as attributes on the characters. What a whole line looks like (heading, list, alignment) is on its line break, so the last line is always plain. A picture is one U+FFFC character with its data in attributes.
- `getMap('notes')`: key `"<client>:<n>"`, value `Note`. Notes are added and never changed or deleted.
- `getMap('meta')`: key `owner`, value `{pub, name}`, written by the owner's page. It counts only if `pub` hashes to the document ID. It tells others who can settle clashes; it grants nothing.
- `getMap('commits')`: key `"<client>:<clock>"`, value `{message, author, branch?, kind, parents, snapshot}` (section 6.8). Added and never changed. Unlike notes, they are optional: text without a commit is still safe.

```ts
interface Note {
  author: string                    // display name, not verified
  client: number                    // Yjs client ID
  n: number                         // 0, 1, 2... per client, no gaps
  seen: Record<string, number>      // client -> how many of its notes had been received
  from: number                      // first character number typed by this client
  to: number                        // one past the last
  sv: Record<string, number>        // Yjs state vector when the note opened
  dels: [client: number, clock: number, length: number][]
  online: boolean                   // connected when the note opened
  branch?: string                   // the branch it was made on; absent on main. Picks made while merging: `merge-<client>`
  unaware?: true                    // others' changes had arrived, but the page had not shown their clashes yet
  undid?: string                    // whose change was taken back in Review; only for telling that person
  pub?: string                      // picks only: public key of the owner, or of a device with a grant, base64 SPKI
  sig?: string                      // picks only: base64 signature
  grant?: Grant                     // picks made without the owner key: why this device may pick
}

interface Grant {
  owner: string                     // owner public key; it hashes to the document ID
  room: string                      // public key of the document's room
  roomSig: string                   // owner key's signature for the room
  user: string                      // account whose device it is
  sig: string                       // room's signature for the device key
}

interface Clash {
  versions: { author: string; note: string; text: string }[]  // text '' means deleted
  merged: string                               // what the document holds there now
  visible: { from: number; len: number }       // range in the current text
  duplicates: DeletedRun[] | null              // set when every version is the same
  emptied: DeletedRun[] | null                 // set when no text is left there: the deleted characters
  before?: string | null                       // what stood there before every version; null once that is unclear
}
```

"Clock" here is Yjs's character counter, not time. `X has seen Y` means `X.seen[Y.client] > Y.n`.

**Example.** The line came from client 1. Asha, client 22, offline, changes "5" to "6":
`{author:"Asha", client:22, n:0, seen:{}, from:0, to:1, sv:{"1":17}, dels:[[1,10,1]], online:false}`

**Owner key:** ECDSA P-256 through Web Crypto. The document ID is the first 16 bytes of SHA-256 of the public key, as 32 hex characters. The signature covers every note field and the picked text, in the fixed order in `reference/core/owner.mjs`. `branch` comes last, and only if the note has one, so older signatures stay valid.

**Chain for co-owners, and for the owner's other devices:** document ID → owner key → room key → device key → pick. Each arrow is a hash or a signature inside the note, so every device can check it offline.

**Browser storage.** For a branch, `<docId>/<branchId>` takes the place of `<docId>` in the first two rows and in the lock's name.

| Where | What |
|---|---|
| IndexedDB `doc:<docId>` | Yjs changes, written by y-indexeddb |
| localStorage `open-note:<docId>` | The unfinished note and the last 5 closed ones. It must be a synchronous store, so a crash cannot lose it |
| IndexedDB `owner-keys` | The private keys of owned documents, and this device's own key. Never sent to the server or put in a share link |
| localStorage `access:<docId>`, `account` | Last known role, grant and account, so the page knows them offline. The server does not trust them |
| localStorage `reviewed:<docId>` | What this device has reviewed: a Yjs snapshot, the pieces kept since then, and this person's own client IDs. No text |
| Cookie `__Host-session` | Random session token, `HttpOnly`, so pages cannot read it. `__Host-flow` and `__Host-join` exist for 10 minutes while someone signs in with Google. On local http the names have no `__Host-` |

**Backup file for the owner key:** JSON with `version`, `docId`, `pub` and the private key as PKCS8. On import, check that `docIdOf(pub) === docId` and that a test signature verifies.

## 6. Behaviour

### 6.1 Recorder
- A note opens at the first local edit and collects everything until `closeNote()`.
- It listens to `beforeTransaction` and `afterTransaction` and handles only local transactions. It skips origins `NOTE` and `PICK`. Transactions that change nothing must not leave a note open.
- `recover()` finishes notes left by a crash or reload, under their old client ID. That includes notes closed just before, because the browser saves the document a moment later than localStorage. The prototype lost those. It ignores typed or deleted text that was never saved.
- `pick()` signs first, then checks that nothing changed while signing, then writes. If something changed, it starts again.

### 6.2 Clash finder
Two versions clash when all of these are true:
1. They touch the same word, or their edits touch or overlap.
2. Neither author had seen the other's note.
3. At least one of them was made offline, or they were made on different branches.
4. The merged text differs from at least one version.

Then:
- A later note replaces the parts of older notes that its author had seen. Untouched parts of the older note stay as they were.
- If that place was an open clash for the author, only a settling note replaces everyone's version. Anyone else replaces only their own, and the clash stays open even if they are online by then. (The prototype closed it in that case.)
- Each person is listed once, with their newest version, however many notes they typed it in. If someone else's version arrived while they were typing, theirs is still only what they wrote, not the mix on their screen. A letter of theirs that someone else deleted counts until they write the place anew, which includes replacing all of their own letters there.
- Places changed in one note are separate if any character that its author could see lies between them, so changing two neighbouring words one at a time gives two places. Text that others typed there unseen, or that had been deleted before, does not count: a deleted line is one place, and its card shows all of it. (The prototype split the line there. Its card then showed part of the line, or there was no clash at all.) A replacement that everyone in the clash had already seen does not widen it. (The prototype joined them, and a pick could then drop an undisputed change.)
- If nothing is left in the text (one person deleted "boats", another shortened it), a pick of "deleted" lists the already deleted characters in `dels`. Otherwise the note would not say which clash it settles. (In the prototype such a pick did nothing.)
- Versions with the same text are one choice, listing everyone who wrote it. Capitals and spaces count as differences.
- If all versions are the same, `duplicates` lists the extra characters. The owner's page deletes them with a signed note that types nothing, so two owner devices doing it at once cannot write the text twice. Until then the place is shown once and stays locked. If someone changes it before their page has locked it, that is an ordinary edit and not a clash with the people who agreed.
- Every visible character inside a clash belongs to at least one listed version. If needed, whoever typed it is listed too. (In the prototype, about 1% of random clashes hid such text, and a pick would have deleted it.)
- A clash covers a whole replacement, never part of one: "6 ships" against "7 boats", not "6" against "7 boats".

| Case | Result |
|---|---|
| Different words | Merged, no clash |
| 5 becomes 6 and 7 | `Asha: 6`, `Ravi: 7` |
| One deletes, one changes | `Asha: (deleted)`, `Ravi: 7` |
| Same person edits twice | Only the newest version is shown |
| Ravi saw 6, then wrote 7 | No clash; 7 is newer |
| Late offline version after a pick | New clash: the pick against the late version |
| Owner picks differently on two offline devices | New clash between the picks |
| Fake or altered pick | Counts as one more version; the clash stays open |
| Everyone online, on the same branch | No clash box |
| Two people make exactly the same change | Shown once, with no choice to make. The owner's page removes the extra copy |
| New text typed right beside an open clash | Stays out of the clash, unless the author's page had not shown the clash yet (`unaware`). Then it continues their version |

### 6.3 Editor
- An open clash is a CodeMirror replace decoration over `visible`, or a widget when `len` is 0.
- Lock that range for everyone with `changeFilter`. **The filter must return `true` for transactions with `ySyncAnnotation`.** Otherwise it blocks remote changes and the editor stops matching the document.
- Yjs undo writes straight to the document and can bypass the lock. The finder handles this safely, so do not add a workaround.
- Picks are not part of undo.
- Run the finder after a note closes and after remote changes, delayed by about 150 ms. Never run it on every key, and never while a note is open.

- Formatting comes from other people, so `core/format.ts` checks every value before it is drawn. Links may only be `http`, `https` or `mailto`. Pictures may only be embedded JPEG, PNG, GIF or WebP.
- Pasted HTML is read in an inert document and never inserted.
- If two people format the same words differently without seeing each other, one format wins on every device, with no clash. Words are never lost this way.
- After receiving formatted text, Yjs deletes format markers that do nothing. Each device does this for itself; it gets no note and is not sent (`isTidying`).
- `rich.ts` replaces the sync plugin of y-codemirror.next, which cannot say how inserted text should look.

### 6.4 Sync
Binary frame: 1 byte type, 4 bytes message ID (big endian), then the payload.

| Type | Name | Payload |
|---|---|---|
| 1 | `hello` | Yjs state vector |
| 2 | `missing` | Yjs update the other side lacks |
| 3 | `change` | Yjs update with text and note |
| 4 | `saved` | Empty; the ID matches the stored message |
| 6 | `control` | JSON. From the server: this person's view of people and rules, or a grant. From the browser: a request (`Ask` in `core/roles.ts`) |
| 9 | `branch` | The Yjs update of a whole branch, for a page that wants to merge it or look inside. A `control` message just before says which branch it is |
| 7 | `refused` | Empty; the change with this ID was not accepted |
| 8 | `proposal` | The Yjs update of one person whose changes wait for the owner |
| 5 | `presence` | JSON: name, cursor, selection, unsent letters. Forwarded with the sender's connection number as the ID; empty when they leave. Never stored |

1. The browser connects to `/ws/<docId>` and sends `hello`. The server first answers with `control`: what this person may do.
2. The server replies with `missing`, then its own `hello`.
   A `change` that arrives before `missing` is ignored, as `missing` includes it. Applied early, it could delete text while its note still waits for something the browser lacks.
3. The browser applies `missing`, replies with its own `missing`, and is now online.
4. While online, it sends 400 ms after typing stops, or every 2 seconds during constant typing.
5. The server stores, applies, replies `saved`, and forwards the update as `change`.
6. After a disconnect, retry with growing random delays up to 10 seconds. The handshake resends anything unconfirmed; duplicates are harmless.

Presence is sent at most every 80 ms, only when something changed and someone else is here. There is no regular "still here" message, as it would keep the room awake. Someone new is answered by everyone already there. Unsent letters are drawn over the text in the typist's ink, never put into the document, so rule 1 holds. Two people who type at the same spot within that moment can still end up with their letters in either order.

Status text: `Offline, saved on this device`, `Saving...`, `All changes saved`.

### 6.5 Room
- Use the WebSocket Hibernation API. Memory is lost when the room sleeps, so the constructor rebuilds the document from SQLite.
- `requests` holds merge requests, and `branches` the list of branches.
- `rules`, `members` and `refused` hold what is in section 6.7.
- Tables: `changes(id, data)` and `snapshot(part, data)` for main. Branches have `branch_changes` and `branch_snapshot`, with a `branch` column. They are separate so that documents made before branches need no conversion. After 500 changes, merge them into a snapshot in one storage transaction.
- Refuse text frames, frames over 16 MB, and changes that cannot be decoded. Cloudflare's own limit is 32 MiB. A change over 1 MB does not fit in one SQLite row, so it is stored by writing a new snapshot.
- Store a change before applying it in memory. If storing fails, close the connection. The prototype applied first, so after a failed write the room claimed to have text it had never stored, and that text was lost.
- Declare the class under `new_sqlite_classes` in the Wrangler migration.

- A `missing` that adds nothing is confirmed but not stored, as most reconnections send one.

### 6.6 History
- Entries follow the notes' `seen` order, so it is the same on every device. No times are shown, because devices' clocks can be wrong.
- Notes one person made in a row are one entry, as typing is sent at every pause. An entry shows text as its author had it, even if someone typed inside it later.
- A signed pick is shown as settling a clash, with the versions it replaced. A fake pick is shown as an ordinary edit.

### 6.7 People and roles

| | Read | Edit | Settle clashes | Decide on offline changes | Manage people |
|---|---|---|---|---|---|
| Owner | yes | yes | yes | yes | yes |
| Co-owner | yes | yes | yes | yes | no |
| Editor | yes | yes | no | no | no |
| Suggester | yes | own branch | no | no | no |
| Viewer | yes | no | no | no | no |
| Blocked | no | no | no | no | no |

- The room enforces this for every message, whatever the page shows. People who may not read get no text, no presence and no list of who is here.
- **A new document is private.** From its first claim on, people with the link wait until the owner lets them in, and guests are asked to sign in. The owner can let everyone with the link edit or view, or only people they chose, and can allow guests.
- **Claiming:** the page that holds the owner key signs the account's ID and the room's key. Every account that proves this is an owner, so the spare key file gives a document back to someone who lost their account. Guests may not claim, as a guest exists in one browser only.
- A document whose owner never claimed it has no rules: everyone with the link can edit.
- **Rooms from before 30 December 2026** drop their people, roles and waiting changes, as those belong to accounts that are gone. The text, branches and room key stay. If a room had an owner, it is closed to everyone until somebody shows the owner key again; otherwise a restricted document would be open to anyone with the link.
- **Invitations** are for an address proven by Google, or for a username, and become a role when that account opens the document. If an account has that username or address, the invitation is tied to the account at once, so that a username changed later cannot take it to somebody else. A username nobody has is refused, or whoever takes it first would get the role. An address nobody has yet waits for whoever signs in with Google with it. The People window shows only what the owner typed. Nothing is emailed. The page says it worked only once the room has answered, and keeps the name in the box if it did not. Each account can invite 30 names in 15 minutes, as each answer says whether a username exists.
- **Share links** (`/#<document>~<code>`): the owner can make up to 20, each to view, suggest or edit, with or without guests, for 1, 7 or 30 days or until turned off. The code is 128 random bits, sent as `?link=` on the connection. A link raises a role, never lowers it, and never lifts a block. Ending or turning one off stops new people; the owner may also take back what it gave, where they have not changed it since. Giving the document away turns all of them off. Only the owner is told of them. The page takes the code out of the address at once and keeps it in the tab until it has let the person in, through signing in too.
- **Suggesters** read everything and change only branches they made. From main they start one, one open at a time, also when only owners start branches. They ask for it to be merged (section 6.11), and cannot change main or another person's branch. The room enforces it. Editors have the same right, so a suggest link never lowers them.
- **The list of people** ends at 500. Someone who only looked in makes room for the next. Guests who are turned away are not on it.
- **Signing in as a former guest** keeps the guest's role, including "blocked".
- **Giving a document away:** the owner chooses a member with an account. They become the only owner, and those before them co-owners. The first owner key still makes valid signatures, and the document's ID comes from it, so from then on the server refuses claims with it, and refuses picks signed with it from anyone who is not an owner or co-owner now. The new owner settles clashes with a grant, as co-owners do.
- **Deleting:** the owner types the title, which the server checks. From then on nobody else gets anything, nobody can change the text, and refused changes are not kept. The owner can restore it for 30 days. Then the room's `alarm()` deletes all of its storage, except for a mark that it was erased: without it, any device with a copy would send the text again. Copies on devices cannot be deleted, and the page says so.
- **The activity log** says who let someone in, invited, changed or removed them, changed a rule, decided on offline changes, gave the document away, deleted or restored it, and when. Only the owner and co-owners see it, on request, as it can hold up to 500 lines: the oldest go first. A request that changes nothing writes nothing. Lines are in the order the room wrote them; the time is only shown, as clocks differ. Names are kept as they were then. *(added 31 December 2026)*
- **The People window** shows the owner, the rules and everyone so far. The owner adds someone by username or Google address with a role, changes roles, and has two more controls at the end. *Make someone else the owner* lists the members with an account and asks once more before it acts. *Delete this document* is only on main, as the server checks main's title, and stays disabled until the title is typed. The owner and co-owners also see the activity log, which the page asks for when the window opens and again whenever the room's state changes while it is open. *(added 31 December 2026)*
- **Asking to be let in:** above the text the owner sees "Ravi asks to open this document", with Let them edit, Let them view and Refuse, for at most three people at once, and a button to the rest. The People button shows how many wait. Co-owners see neither, as they cannot let anyone in.
- **Co-owners:** the room signs a grant for a device key when its account may settle. The server refuses picks made with a grant by someone who is not a co-owner any more.
- **Refused changes** of someone who could edit before are stored in `refused` (one merged update for each person and branch, at most 1.9 MB). The owner or a co-owner looks, then accepts or rejects. An answer counts only for the size they looked at, as more may have arrived. Accepted changes keep their author and notes, so clashes appear as usual.
- After a rejection that person cannot edit until their page has deleted its copy. Otherwise the rejected text would come back with their next change.
- Refused changes of someone who never could edit are dropped.

### 6.8 Commits
- A commit is a named point: message, author, parents and a Yjs snapshot, which says which characters existed and which were deleted. It holds no copy of the text, as nothing is ever removed from the document.
- Everyone who may edit can commit, online or offline. A commit is not an edit: it closes the open note first, is written with origin `NOTE`, and never takes part in a clash.
- A new commit's parents are all commits that no other commit follows. People who committed without seeing each other's therefore get two newest commits, and the next one joins them.
- Order: by the longest chain of parents, then by ID. Like history, no times are shown.
- **Comparing** walks through the characters once and checks each against both snapshots. It shows added and removed text with who typed it, and text whose look changed. Whole words that were deleted and typed again unchanged count as the same.
- **Restoring** is an ordinary edit with a note: it deletes what was not there and types what is missing. Nothing is erased, it can be undone, and it can clash with someone's offline change like any other edit. It starts from the comparison, so people see what will change. Uncommitted work is committed first. It is refused while a clash is open, as it would change locked words.
- Commits come from other people, so damaged ones are ignored.

### 6.9 Branches
- A branch is a document of its own that starts as a full copy of another one: text, notes and commits. People on it type together live, exactly as on main. The address is `#<docId>/<branchId>`, and `/ws/<docId>?branch=<branchId>` for the server. Main has no ID, so old links stay the same.
- One room holds all branches, so people, roles and rules are shared. Changes, cursors and "who is here" go only to people on the same branch. A branch's text is in the room's memory only while somebody has it open.
- Whoever may edit may start a branch and update one from the branch it was copied from. **The server makes the copy**, as the text can hold a co-owner's picks, which an editor may not send. It copies and decides nothing: the clash finder on every device marks words that both sides changed, and the owner or a co-owner picks as usual.
- **The map:** the Branches window draws each open branch as a line from the branch it came from to its card, in the ink of whoever made it. The card shows who is there now, whether it waits to be merged, and a button to go there. "Look inside" shows its first words and who wrote how much, without going there. The list says the same in words, so the drawing is hidden from screen readers. From six branches on there is a field to find one.
- **The quickest way** to another branch is the Branch menu, which lists all of them with who is there.
- **The owner decides** in the same window: Protect main (section 6.11), and whether only the owner and co-owners may start branches. The server enforces both. *(added 30 December 2026)*
- Everyone who may read sees who is on which branch, by name only. Cursors and letters still stay on their own branch.
- Whoever made a branch, the owner and co-owners can rename it, close it and open it again. A closed branch is read-only on the page and out of the list. Nothing is deleted. The server still takes text that somebody typed on it while offline, so that nothing is lost.
- At most 20 branches are open and 100 stored. Open branches have different names.
- Refused changes (section 6.7) belong to the branch they were made on, and are looked at and decided there. A decision that waits on one branch does not stop that person on another.
- Starting, updating and closing need internet. Everything else works offline on a branch that the device has opened before. One that it has not opened shows a message and cannot be typed in, as it would look like an empty document.
- Each branch has its own storage and lock on the device. Changing branch loads the page again, which gives a new client ID (rule 7 in section 4).

### 6.10 Merging
- A branch is merged into the one it was copied from, by the owner or a co-owner, as merging can mean settling clashes. It is done on the page of the branch that changes: "Merge into main..." on a branch goes there first.
- **Nothing changes until the end.** The page fetches the branch and puts both sides together in a separate document. The usual clash boxes are settled there, and the comparison shows what will change. Merge is possible only when no clash is open.
- What others do on either side meanwhile is brought in. The target's changes arrive live. The branch is fetched again on Merge, and if it changed, the person looks again.
- The outcome reaches the target as one step with all its notes, so others never see half a merge.
- Picks made in a preview carry `merge-<client>` as their branch, a name nothing else has. An edit typed on either side at the very moment of the merge therefore shows as a clash in the target and is not mixed in silently.
- The merge is a commit of kind `merge`. Its first parent is the target's last commit and its second the branch's. Text on either side without a commit gets one first, so the target can always be restored to how it was.
- Merging again later shows only what is new.
- The branch is closed afterwards unless the person unticks that. The server first checks that the target holds everything on the branch. If somebody typed on it at the last moment, it stays open and the person is told.

### 6.11 Merge requests and Protect main
- **Protect main** is a rule only the owner can set, off by default. Then only the owner and co-owners change main directly. For editors main is read-only, with a button to start a branch. Viewers and everyone's rights on branches stay the same.
- The server enforces it. An editor's change to main, for example typed offline before they knew, goes to the owner as in section 6.7. Meanwhile that person can work on branches.
- **A merge request** asks for the open branch to be merged into the one it came from, with a short message. Anyone who may edit can make one, online, and one can be open for each branch. Changes made on the branch afterwards are part of it.
- The owner and co-owners see open requests above the text on every branch. "Review" opens the Merge window; "Decline" can give a reason, which people on the branch see. Whoever asked can withdraw it. Closing the branch withdraws it too.
- A request becomes "merged" only after the server has checked that the target holds everything on the branch, however it got there. The server never merges by itself.
- The newest 50 requests are sent to pages, in the list of past ones. People who may not read get none.

### 6.12 Branch graph
- The Commits panel draws the graph in the margin of its list, as inline SVG with no library: a dot beside each commit, a ring for a merge, and a line to each parent. The list says the same in words, so the drawing is hidden from screen readers.
- One lane for each branch, main always first. A lane is used again once its branch has been merged. Commits made on one branch by people who had not seen each other's stand side by side. No line runs through a commit that it does not belong to.
- Main is dark, the first three branches have colours that colour-blind people can tell apart, and later ones are grey. Every branch is also named, in the legend and beside its commits.
- It is worked out from the commits in the open document, so it works offline. Commits on another branch appear once they are merged here, and the panel says so. A branch started from text that nobody had committed has no commit to leave from, so its line starts by itself.
- The tour tells a short story in steps: a branch, edits on both sides, one clash settled in the preview, and the merge. It uses the same documents, commits and preview as the editor, and then looks in main for every edit in its own separate record. There the graph shows both branches before the merge too, as the page holds both.

### 6.13 Look
- **Themes:** light is ice silver, aubergine and marigold; dark is midnight navy and warm stone, with crimson for the bar, the main buttons and whatever is chosen. The page follows the device until somebody chooses, and shows the right theme from its first moment. Colours that people gave their text are stored as they are and only drawn lighter in the dark theme.
- **Readable:** text has a contrast of at least 4.5:1 and the edges of controls 3:1, in both themes. The bar keeps the colour of its theme whatever happens. Marigold marks changes made offline, and is the second stroke of the logo, which lies pale under the page. Nothing is said by colour alone.
- **Typefaces:** Fraunces for the logo, the title of the document, the names on folders, and the headings of the opening page, the panels, the windows and the tour; Atkinson Hyperlegible for everything people write, read or press.
- **An application window:** on a computer (58rem and wider) the document fills the window. Bars at the top and the bottom stay, and only the desk between them moves. On a smaller screen the whole page moves, without menus, and the folders wait at the bottom.
- **Sizes** are in `rem`, and one size scales them all: 17 px up to a window 1920 px wide, then growing with it to 26 px at 3840. Browser zoom still works. Hairlines, outlines and shadows stay in pixels. On a phone held sideways the bar scrolls away and only the tools stay. *(added 30 December 2026)*
- **Menus:** File, Edit, Insert, Format, Branch, View and Help under the title, with the keys beside each entry. They hold nothing that exists only there, except line numbers and the list of shortcuts. Arrow keys move in and between them.
- **The page:** a sheet as wide as paper, with margins, on a desk. There is no ruler and there are no page breaks, as nothing would stand behind them. An empty document says that the first line is the title. A loose sheet looks out from under it, and a second one once something was committed.
- **Folders:** Review, Commits and History are buttons down the right edge, and the open one is a panel beside the text.
- **History** is a line through time, the newest at the top, with everybody's letter on it. Several edits in a row by one person say the name once. It can show one person, or only what was added, removed or settled. Long pieces are cut until somebody asks for all of them.
- **Where the text is:** the bar at the bottom always says two things apart: whether this device has the text, and whether the server has. A click or Ctrl+S explains both, whether the editor opens without internet, and whether the browser promised to keep the data. Each is asked from the browser or the connection. It claims no more than that: a browser does not promise that a letter outlives a power cut.
- **Clash cards:** one card for each version, in its author's ink, with the name and the words. Cards overlap only over empty edges, never over words. Up to three short versions lie beside each other; more, or longer ones, lie below each other. This has to stay clear with 10 versions.
- **Around a clash:** a strip says how many are open and goes to each. Chosen words glow for a moment. The glow ends at once if the same words clash again: a half typed answer must never be lost.
- **Movement:** things with weight spring a little too far and come back: buttons, windows, cards, people who join. Cards of a clash come from both sides; those not chosen drop out of the page. It never delays typing or a choice, the text itself only moves in once when a document opens, and nothing goes on moving by itself for more than five seconds. A document is never turned or stretched while it opens or while somebody types in it, as the editor would measure its lines wrongly. `prefers-reduced-motion` turns it all off.
- **Without a connection:** a large badge in the free space of the bar says so, in white on aubergine or stone on crimson, with a crossed-out cloud. It drops in once and stays still. When the connection is back it says that everything is saved for two seconds, and goes. On a small screen it is a strip below the buttons. It never covers anything in the bar. A page that has just opened waits a moment before it calls itself offline.
- **Changing the theme:** a wide brush paints the page for the dark theme, in four strokes that are wet at the edge and drip. An eraser rubs the light one back, with crumbs. Each takes about a second and a half, and the new colours are there from the start, so typing goes on meanwhile. Of two quick choices the last one counts. A device that changes its own theme changes the page at once.
- **Changing the branch:** the page is seen from above. It gets smaller until the line between the two branches can be seen, as on the map, and then the other page comes closer. A new branch is a copy that is carried along that line, which grows behind it. Every sheet shows its real words and a ribbon with its name. The browser loads the page again in the middle of this, so the first half ends and the second half begins with the same picture. That picture stays until the text is there, or for two and a half seconds.
- **Merging:** the Merge window is the sheet of the branch, lying on the page it goes into. It comes in along the branch's line, or is carried over if the merge was started on the branch. On Merge the window is gone at once: the sheet settles on the page, each new line goes from it to its real place in the text, where its ink dries, and the ribbon goes to the commits. The merge is done before this starts, so it holds nobody up. A message in the corner says how to go back.
- **Tools:** drop-down lists show what each entry does, such as a heading in its size. Colours, links and saving hang under their tool and go away with Escape or a click elsewhere. The scrollbar of the document is a ruler, and marks beside it show where others are writing and where versions wait for a choice. A browser that cannot style a list or a scrollbar shows its own.
- **A name has its colour from the start:** on the opening page the name is written in the ink that this person will have in every document.
- **Movement that says something:** a dot runs from "on this device" to "on the server" while text is on its way. The page of the opening screen glides to the place of the document. A commit sends a copy of the page into its folder. Tools grow under the pointer, and the logo under the page slides as the text scrolls.
- **Opening page:** a page to start on, on the same desk as in the editor, with the same bars and the same pale strokes of the logo. The folders lie on that desk too. A new document begins with that page moving into its place. Three people with their cursors change the last word of the headline, as in the editor. The page says in one sentence what this is; features belong in the tour, the README and the talk. The bar at the bottom says when the editor itself is stored on the device.
- **Tour:** a window over the opening page or a document, with five lessons to try: two versions, no internet, branches, who decides, and ten people. It is the page `/demo` inside an `iframe`, so its editors never meet the open document. `/demo#ten` opens one lesson as a page, for a projector.
- **Recent documents:** People who come back see their last 12 documents, in the order they opened them, without times. Each is a coloured folder with its title on the cover, the last one the largest. The page in it shows the first words, which are kept in the same list, and springs up when it is pointed at. One that is taken off the list bursts, and the others slide into the gap. Signing out clears that list, and losing access to a document takes it off. A link to a document asks only for a name.

### 6.14 Review
The clash finder only speaks up when people could not see each other's edits. A line that somebody deletes online just goes. Review shows such changes to whoever decides.
- **What is listed:** everything others added or removed since this person last kept it, grouped by person. What one person did in one place is one change, such as "red" becoming "blue". It is worked out from the text and its notes, so nothing about it is shared, sent or checked by the server.
- **What is not:** own edits; characters inside an open clash, as its cards show them; whatever a pick decided, if whoever picked had seen it; places whose text is the same again; and changes that only touch formatting. Matching edits whose extra copy went by itself are listed, as nobody looked at them.
- **Own edits** are recognised by client ID, not by name, as anybody can use the owner's name. The same person's edits on another device are therefore listed.
- **Keep** is remembered on this device only. Once nothing is left, all of it becomes one new snapshot. The first time, it starts from the text as it is when the server's copy has arrived. A merge made on this page counts as seen, as its preview showed it.
- **Undo** is an ordinary edit that syncs and can clash like any other. It works through the characters from the end, deleted ones included, and gives removed text the look it had in the snapshot; text added and formatted since then comes back plain. Its note names whose change it was (`undid`), and can be undone with Ctrl+Z.
- **In the text**, added words are green and removed ones red and struck through, with a name. Only while the Review folder is open: while writing, the text stays clean. Nothing is drawn against an open clash, or a half typed answer could be lost.
- **Clash cards** show whoever may choose what stood there before, and mark the new words of each version.
- **Two views:** the bar says Owner, Co-owner or Editor. Whoever decides has the Review folder first, and a button in the bar that counts what waits. Editors have neither.
- **The folder** says first how many changes wait and from how many people. Each change is a card that says what was done and in which line, with what went above what came, and Keep and Undo below.
- **Editors are told** in a corner when their own change was undone, and when somebody chose between their version and another. The message stays until it is closed.

### 6.15 Accounts
- An account signs in with Google, with a password, or with both. A guest is only a name in one browser.
- **Passwords:** a username of 3 to 30 characters and a password of at least 12. It may not be a common one, one character repeated, or mostly the person's own name or address. Only a salted scrypt hash is stored (N=2^14, r=8, p=5), which names its own settings, so they can be raised later.
- **Usernames** are lowercase, unique, and seen by others: owners invite people by them. The Account window shows the initial, name and username on top, with a button that copies the username, and has four tabs: Profile (name, username and colour, saved together), Sign-in, Devices and Shared. Every account can choose a username there, also one made with Google, which then needs no password. A new account from Google, or from "Not mine", is asked for one at once, with a suggestion made from its name, and may skip it. While one is typed, the window says whether it is free (60 questions, then a 15-minute wait). A username can be changed 3 times, then after 30 days without a change. That needs the password if the account has one, as the username then signs in. The Sign-in tab lists what would make the account harder to lose, and Devices shows when each was signed in and last used. A name given up is kept for the account that had it: nobody else can take it, or they would get the invitations still waiting under it. *(added 31 December 2026)*
- **An email address somebody typed is not proven.** It is another way to sign in and is shown to nobody else. Invitations never match it. Only Google proves an address.
- **Colour:** an account may choose one of the ten inks. Others see it while that person is there; otherwise the colour follows from the name. *(added 31 December 2026)*
- **Shared with me:** rooms tell the account server who owns a document, and who has an invitation or a role the owner gave, with its title. Documents someone only opened are not recorded. An account sees what was shared with it. *(added 31 December 2026)*
- **Looking after an account:** it keeps its last 50 security events. A page says when another device signed in since this one. Devices unused for 7, 30, 90 or 180 days (the default) are signed out, as the account chooses. *(added 31 December 2026)*
- **Deleting an account** needs the username typed and proof. It happens after 30 days, and can be cancelled until then; other devices are signed out at once. Then the documents it owns alone are erased, for everyone; with another owner they stay. The username stays reserved. A document whose room has not been opened since 31 December 2026 is not known to the account server, so it stays. *(added 31 December 2026)*
- **Recovery codes:** eight, shown once, each works once, stored hashed. One of them and a new password replace a forgotten password. This ends every session, and the person then signs in themselves. Nothing is emailed.
- **The same answer** for a name that does not exist and for a wrong password, after the same work, so that nobody can find out who has an account by signing in. Making an account does tell that a username is taken.
- **Limits:** five wrong passwords for one account from one network wait 15 minutes, fifty from everywhere, and thirty from one network for any names. One network may make 60 accounts and guests in an hour. Tries are counted before the slow check, or many at once would slip through. Of an IPv6 address the first half counts, as one home has all of the second half.
- **Google** is the code flow with PKCE, state and nonce. A Google address equal to one that somebody typed never joins the accounts by itself: the page asks for the password of that account. "Not mine" makes a separate account and takes the unproven address from the other one. Otherwise somebody could register another person's address first and wait for them.
- **Changing** a password, an address, the codes or Google needs the password, or a sign-in with Google less than 10 minutes old. A new password ends all other sessions. The last way to sign in cannot be removed.
- **Sessions** are random tokens, stored hashed, until 180 days after last use. The Account window lists them by device, and can end them. Ending one also closes the documents it has open.
- **Signing in as a former guest** keeps the guest's place in every document.
- **Requests** that change something need this site's `Origin` and at most 10 KB. WebSockets from other sites are refused.
- **Headers:** a Content-Security-Policy allows only the site's own files and its inline scripts, and no other site may frame it.
- Without the Google secrets the Google buttons are missing and the rest works.

### 6.16 Public page *(added 31 December 2026)*

- The owner publishes main as a web page at `/p/<16 hex characters>`, the same address every time. It is a copy: later edits show only after **Update page**. It holds words, look and pictures, and no names, history or deleted text.
- The owner's page sends a hash of the page as they saw it, and the room publishes only if its own matches. The owner's page refuses while a clash is open, as the server does not look for clashes (rule 4).
- Each page is its own Durable Object, so visitors never reach the document's room. It is served with no scripts, no frames and nothing from elsewhere, and asks search engines not to list it.
- Unpublishing, deleting the document and erasing it remove the page. Restoring does not publish it again.
- Anyone can report a page, five times an hour from one network. Whoever runs the site lists reports and blocks a page with the secret `ADMIN_KEY`; a blocked page cannot be published again.

### 6.17 Merging by file *(added 31 December 2026)*

- **Hand over my changes** saves a `.variorum` file: a marker, the document and branch, and the whole Yjs state. So nothing can be missing from it, and bringing it in twice does nothing.
- **Bring in changes** shows what would change, then applies it as changes from someone else: they keep their authors and notes, so clashes appear as usual, and are sent to the server when there is one.
- Refused: another document or branch, a damaged or newer file, over 16 MB, nothing new, someone who may not edit here, and a pick this copy lacks unless the owner or a co-owner brings it in, as the server would refuse the whole change from an editor.

### 6.18 Notices, contributions and opinions *(added 31 December 2026)*

- **Shared with you:** a signed-in person is told once of each document shared with them that they have neither opened nor dismissed. What was shared before this existed counts as seen.
- **Contributions:** words written, still in the text and removed for each person, worked out from the history. Pasted text counts for whoever pasted it, and a chosen version for whoever chose it.
- **Opinions:** whoever can edit says which version of a clash they prefer. It is kept in the document, so it works offline, is tied to the exact versions, and lapses when one changes. It settles nothing.

### 6.19 Spelling and grammar *(added 1 January 2027)*

- **Check writing** in the bottom bar turns it on, for someone who may edit. It stays on in that tab, and pressing again frees its memory. The engine, harper.js, runs in a worker on the device.
- **Fetching:** the engine is about 8 MB to download (20.6 MB unpacked). After the document has synced, a computer fetches it in the background, into a cache of its own that the service worker serves. A small screen, data saver, a 2G or 3G connection or less than 200 MB of free storage fetch nothing until asked. A new version of harper.js has a new file name, and the old one is deleted. A download that fails is tried again by itself, after 5 seconds and then twice as long each time, or when the internet is back.
- **In the text:** a wavy line for spelling and a dotted one for grammar. A click, or F7 for the next, opens a card with up to three corrections, "Ignore" (until the page is reloaded) and, for spelling, "Add to dictionary" (kept on this device). The word being typed is left alone, and the browser's own checker is off meanwhile. English can be American, British, Australian, Canadian or Indian.
- **Never marked:** code, links and addresses, pictures, words in other scripts, names of people in the document, and advice about style and readability.
- **A correction is an ordinary edit** with its note: it syncs, can be undone, and can clash like any other. Findings are worked out on each device, never stored in the document or sent.
- **No mark touches an open clash**, or its box would be drawn again and a half typed answer lost.
- The Content-Security-Policy allows `'wasm-unsafe-eval'` for the engine, which does not allow JavaScript's `eval`.

## 7. Start-up order

The order matters; a wrong order loses notes or creates false clashes.

1. Get a Web Lock named `doc:<docId>`. If another tab holds it, show "Already open in another tab" and stop. Two tabs would share IndexedDB and could send each other's text without its note.
2. Create the document and wait for y-indexeddb's `whenSynced`.
3. Create the recorder and call `recover()`.
4. Load the owner key, if there is one, and the last known role.
5. Create the editor and show clashes.
6. Connect.

A new version of the app takes over at once. A page nobody has typed in reloads by itself; otherwise it offers a Reload button.

For development and demos, `?device=2` adds a suffix to every storage and lock name, so one browser can act as several devices. Also call `navigator.storage.persist()`.

## 8. Known limits

- Someone who may edit could use changed client code to delete notes. Signatures only stop fake picks.
- The server now decides who may read and edit, and vouches for co-owners, so it has to be trusted with that.
- A viewer can copy what they read, and someone who loses access keeps the text already on their device.
- A file of changes holds the whole document, and cannot be taken back once given.
- The writing check knows English only and misses some mistakes. Safari and Firefox do not say how fast the connection is, so a computer with them always fetches its engine.
- Opinions on clashes carry names that are not verified, and someone with changed client code could write them in another's name.
- At most 20 branches are open at once, so at most 20 people can suggest at once.
- Where guests are allowed, a blocked person can come back as a new guest.
- Names in the text's history come from each person's page and are not verified. The People window shows the server's names.
- The room refuses any single message over 16 MB. Pictures are shrunk to about 200 KB, and none can be added once a document holds 8 MB, so this should not be reached.
- Whoever has the spare key file of a document can make it theirs, until it is given to someone else.
- Every device still accepts a pick signed with the first owner key, as it checks picks offline. Only the server refuses them, so after a document was given away, a former owner who keeps the key could still settle clashes on a copy that never reaches the server.
- Edits that touch count as a clash even if a person would not call it one, such as splitting a line right beside a changed word.
- Two people online in one word during network delay can still produce mixed text. They see it and fix it.
- Frequent remote changes close notes often, so notes add up. 1,000 notes on 10,000 words took 271 KB, and the finder took 0.13 seconds.

- A commit's message and author are not verified, like the names in history.

- Each branch is a full copy, so documents with many pictures use more storage for each one.
- Going back to before a merge is a restore. As in git, merging the same branch again does not bring its old text back, because the target has had it already. Restoring the merge commit does.
- What was reviewed is kept for each device, so an owner with two devices goes through the changes on both. Clearing the browser's data starts again from the present.
- Requests are shown on the page only. Nobody is emailed.
- Someone who loses their password and all recovery codes, and has not added Google, cannot get into their account again.

## 9. Milestones

Finish one, run its checks, then stop for review.

Claude writes every part, porting from `reference/`. The first deployment happens after M1, not only in M6, so that Cloudflare problems show up early.

**M1. Two windows, one document.** Project set-up, `core/doc`, `core/protocol`, `core/recorder`, `web/sync`, `web/editor` without clashes, `server/room`.
- Text typed in one browser context appears in another.
- Text survives a server restart.
- A test proves that every update sent includes the note for its text.

**M2. Offline.** `web/store`, start-up order, service worker, status text.
- Go offline, type, close the page, reopen it offline: the text is there. Reconnect: it reaches the other device.
- Reload in the middle of typing: the note is recovered and no false clash appears.
- A second tab shows the "already open" message.

**M3. Clash finder.** `core/clashes`, with `cases`, `rounds` and `fuzz` ported.
- All ported tests pass. `rounds` reports `wrong: 0` and `copiesDiffer: 0`; `fuzz` reports `differ: 0` and `stuck: 0`.
- In a real browser, "5" changed offline to 6 and 7 gives exactly one clash, `Asha: 6 | Ravi: 7`, on every device.

**M4. Owner pick.** `core/owner`, `core/policy`, clash box, locked words, key backup and import.
- The owner's pick clears the clash on every device.
- A non-owner sees no buttons and cannot type in the locked word, but can type elsewhere.
- A pick signed with another key does not close the clash.

**M5. History and demo.**
- History lists notes in a stable order based on `seen`, with author, typed text and removed text.
- The demo runs 10 in-memory documents with random edits, an offline switch per person, and a "nothing lost" check. The check passes when all visible texts match and, on every device, `typedText(note)` equals what the simulator recorded for each note, including deleted text.

**M6. Deploy and polish.** One Worker serves the built site and `/ws/*`. Keep a script that runs the same server on a laptop as a backup for the finale. List all libraries used in the README, because the hackathon requires it.

## 10. Ask first

- Whether `reference/` may be reused in the submission. Praveen reports that the organisers allow code before 1 January 2027; whether that covers `reference/` is not confirmed.
- A backup owner.
- Majority voting: who can vote, ties, late votes.
- Merging or removing old notes.

## 11. What the prototype has and has not proven

**Passed on 25 December 2026**
- 18 named cases, including Hindi text and edits inside someone else's phrase.
- 150 random rounds with 10 people and one owner, with no wrong clash and no differing copy.
- 160 runs of random edits inside real sentences: every device agreed and the owner could clear every clash.
- In Chrome with a local Durable Object: live typing, an offline clash, locked words, owner pick, undo, reload in the middle of an edit, and a new device joining.
- 520 changes survived a server restart, including one snapshot.

**Not tested:** Safari, Firefox, phones, on-screen keyboards for Indian languages, the service worker, the one-tab lock, `?device=`, key backup, a real Cloudflare deployment, and long-running use.
