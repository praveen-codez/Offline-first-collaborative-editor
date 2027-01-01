# Variorum

An offline-first collaborative editor. Up to 10 people edit one document with rich text, with or without internet. Made for HackAstra problem statement 2.1.

A variorum is an edition that prints every version of a text beside the name of who wrote it. That is what this editor does when people change the same words.

- **Live site:** https://offline-editor.praveencodez.workers.dev
- **Demo with ten simulated people:** https://offline-editor.praveencodez.workers.dev/demo#ten

## What it does

- Sign in with Google, or with a username and password. A forgotten password is replaced with one of the recovery codes you saved. The Account window shows every device you are signed in on, and signs the others out.
- A new document is private: people who open its link wait until the owner lets them in. The owner decides who may edit, only read, or not open it at all, can appoint co-owners, and can let in guests, who need no account. The server enforces it, and changes show on open pages at once.
- If someone loses the right to edit while offline, their changes are not lost: the owner sees them and accepts or rejects them.
- See who is here, their cursors, and their words as they type them.
- Headings, fonts, sizes, colours, highlighting, lists, checklists, quotes, code, links, pictures, alignment, find and replace, and saving as a web page, Markdown or PDF.
- **Publish to the web:** the owner gets a public, read-only page of the document, with a QR code. It is a fixed copy, without names or history, until the owner updates it. Readers can report it.
- **Merging without internet:** File > **Hand over my changes** saves a file. The other person brings it in, sees what would change, and clashes appear as usual. No server is needed.
- Everything works offline, including closing the page and opening it again.
- It can be installed as an app, with its own icon and window: **Install app** on the opening page in Chrome and Edge, or **Add to Home Screen** in the Share menu on an iPhone.
- After reconnecting, edits that fit together merge by themselves.
- If people changed the same words without seeing each other's change, and at least one of them was offline, everyone sees each version on a card in its author's colour, with the name. Nobody's version is silently dropped.
- Only the document's owner and co-owners can choose a version, or type a new one.
- **Review**, for the owner and co-owners: what everyone added (green) and removed (red) since they last looked, to keep or to undo. People are told when a change of theirs is undone.
- The history lists every edit, including deleted text and versions that were not chosen.
- **Check writing:** spelling and grammar, with corrections one click away (F7 goes from one to the next). It runs on your device, so it works offline and your text goes nowhere for it. Its engine is about 8 MB: a computer fetches it in the background, a phone only when asked.
- **Replay** plays the document being written, edit by edit, in each author's colour, with clashes appearing and being settled.
- **Who wrote this?** shows the authors of the selected words, what stood there before, and who settled it.
- **While you were away:** after reconnecting, a short note says who changed how many places and how many clashes are open.
- **Share links:** under People, the owner makes links that let others view, suggest or edit, with or without signing in, for a set time, each with a QR code, and turns each one off when wanted.
- **Suggestions:** someone who may only suggest works on a copy of their own, and the owner or a co-owner accepts or declines it.
- On a clash, people who can edit say which version they **prefer**. The owner still decides.
- **Contributions:** how many words each person wrote, kept and removed, to print.
- A signed-in person is told once when a document is **shared with** them.
- **Keep both**, in a clash, puts every version one after the other in the box, to tidy and use.
- **Suggest**, in a clash, combines the versions with the language model built into the browser, where there is one (Chrome on capable computers). The text stays on the device, and the owner still decides.
- It looks and works like the text editors people know: menus, tools, a page like paper, line numbers if you want them, and keyboard shortcuts.
- A bar at the bottom always says whether your text is on this device and whether it is on the server.
- The opening page shows the documents you opened last, each as a small page with its first words. Only your browser keeps that list, and signing out clears it.
- A light and a dark theme, on computers and phones. It follows the device until you choose. A brush paints the dark one on, and an eraser brings the light one back.

And features like git's, for text and without a command line:

- **Commits:** name a version, compare any two word by word with who typed what, and go back to one. This works offline too.
- **Branches:** work on a copy of the document, alone or together, while main stays as it is. A map shows every branch, who is on it and what is inside, and goes there in one click. The owner can keep branches to the co-owners.
- **Merging:** a preview shows what will change. Where both sides changed the same words, the owner or a co-owner chooses first. Main changes only at the end, in one step.
- **Merge requests and Protect main:** the owner can let changes reach main only through a merge.
- **Branch graph:** shows where branches left and came back.

## Try it in two minutes

On the [opening page](https://offline-editor.praveencodez.workers.dev), choose **Take the tour**. Its first lesson has a clash you can settle at once. For more:

1. Open the tour's last lesson, **Ten people**, and choose **Run the demo**. Ten people edit, five of them go offline, and then they reconnect.
2. The page compares all ten copies and the server's with its own separate record of every edit, and shows the result.
3. Choose versions in Asha's window, or choose **Settle all clashes**.
4. In the lesson **Branches**, press the button step by step. Ravi works on a branch while Asha changes main, you settle their clash in the preview, and the graph shows the merge.

With real devices:

1. Make a document on a laptop, choose **Copy link** and open the link on a phone. The laptop lets the phone in under **People**.
2. Turn off the internet on both, and change the same word to different things.
3. Turn it on again. Both show both versions, and the laptop can choose.

## How it works

- **Merging** uses Yjs, a CRDT library: every copy that has received the same edits has the same text, in whatever order they arrived.
- **Clashes** are our own work. Yjs alone would turn "6" and "7" into "67". Each batch of edits carries a note of what its author had seen, so every browser can work out which edits were made without knowledge of each other. No clock times are used.
- **Branches** are not real git. A branch is a full copy of the document, and the notes also say which branch an edit was made on. To the clash finder, someone on another branch is like someone who was offline, so branches merge word by word where git compares lines. A commit holds a Yjs snapshot, which is small because no text is ever removed.
- **Ownership** can be checked by any device, even offline. A document's ID is a hash of its owner's public key, and each choice is signed. Co-owners sign with their own device's key, which the server vouches for and the owner key vouches for the server.
- **The server** stores changes, passes them on to those who may read them, and refuses the rest. It never merges by rule or picks a version.

`SPEC.md` describes the design in full.

## Run it yourself

Needs Node 22.18 or later.

```
npm install
npm start
```

Then open http://localhost:8787. Add `?device=2` to act as a second person in the same browser.

| Command | What it does |
|---|---|
| `npm test` | Unit tests, then random runs of the clash finder |
| `npm run check` | Type check |
| `npm run test:auth` | Accounts, sessions, recovery and Google, against the server itself |
| `npm run test:account` | The same in a real browser |
| `npm run test:access` | Roles, against the server itself |
| `npm run test:demo` | The tour's ten people and branch lesson in a real browser |
| `npm run test:review` | Review in browsers: marks, keeping, undoing and the messages to editors |
| `npm run test:look` | Both themes on a computer and a phone, and whether all text can be read |
| `npm run test:map` | The map of the branches, going between them, and the movements for it |
| `npm run test:merge` | Merging a branch in real browsers |
| `npm run test:writing` | Spelling and grammar in real browsers, also offline |
| `npm run backup` | Runs the last build on a laptop with no internet |

The browser tests use an installed Edge on Windows, or Chrome elsewhere. `CLAUDE.md` lists the other tests.

### Deploying

Cloudflare builds and deploys every push to `main` (Workers Builds, connected to this repository). Its build command is `npm run check && npm test && npm run build`, so a push that fails the type check or the unit tests does not go live. The browser tests do not run there. `.node-version` keeps its build on Node 22, as on the laptop.

`npm run deploy` does the same from a laptop. To stop pushes from deploying, for example before a demo, switch on "Disable builds" in the Worker's Build settings.

### Public pages

To read reports about public pages and take one down, run `npx wrangler secret put ADMIN_KEY` once with a long random value. Then `ADMIN_KEY=... node scripts/reports.ts https://<your site>` lists the reports, and `... block <page name>` takes a page down. Without the secret, nobody can.

### Google sign-in

Without these two secrets everything works except the Google buttons. To have them:

1. In the [Google Cloud console](https://console.cloud.google.com/auth/clients), make an OAuth client of type "Web application" with the redirect address `https://<your site>/auth/callback`.
2. Run `npx wrangler secret put GOOGLE_CLIENT_ID`, then `npx wrangler secret put GOOGLE_CLIENT_SECRET`, and paste each value when asked.

To try it on your own computer, add `http://localhost:8787/auth/callback` to the redirect addresses, and put both values into a file `.dev.vars`, one `NAME=value` in each line. Git leaves that file out.

## Known limits

- Where the owner lets in guests, someone they removed can come back as a new guest.
- Someone who loses access keeps the text that was already on their device, and a viewer can copy what they read.
- Names in the history come from each person's page and are not verified.
- Invitations are not emailed. The owner sends the link.
- A file of changes works only for a document that both devices have opened before, and holds its whole history.
- A document has at most 20 open branches, so at most 20 people can have suggestions open at once.
- The words of a version chosen in a clash count, in Contributions, for whoever chose it.
- Someone who loses their password, their recovery codes and the spare key file of a document can no longer decide about it.
- Two people who are both online and type in the same word within the same second can still get mixed text. They see it at once and can fix it.
- If two people format the same words differently while offline, one format wins without asking. Words are never lost this way.
- Starting a branch, updating it and merging need internet. Everything else on a branch that was opened before works offline.
- The graph shows commits of another branch only once they are merged. There is no cherry-pick, rebase or tag, and going back to before a merge is a restore.
- There are no tables. Pictures are shrunk to about 200 KB each, and a document stops taking them at 8 MB.
- The writing check is for English only, so Hindi written in Latin letters is marked as misspelt. It also misses some mistakes. While it is on it uses about 200 MB of memory. On a phone its button is at the end of the page.
- Tested in Edge, on Windows. Safari, Firefox and on-screen keyboards for Indian languages have not been tested systematically.

## Libraries used

| Library | Used for | Licence |
|---|---|---|
| [@codemirror/commands](https://www.npmjs.com/package/@codemirror/commands) 6.11.2 | Text editor: keys | MIT |
| [@codemirror/search](https://www.npmjs.com/package/@codemirror/search) 6.7.3 | Find and replace | MIT |
| [@codemirror/state](https://www.npmjs.com/package/@codemirror/state) 6.7.6 | Text editor | MIT |
| [@codemirror/view](https://www.npmjs.com/package/@codemirror/view) 6.44.5 | Text editor | MIT |
| [@fontsource-variable/atkinson-hyperlegible-next](https://www.npmjs.com/package/@fontsource-variable/atkinson-hyperlegible-next) 6.0.0 | Typeface | OFL-1.1 |
| [@fontsource-variable/fraunces](https://www.npmjs.com/package/@fontsource-variable/fraunces) 6.0.2 | Typeface for headings and the logo | OFL-1.1 |
| [harper.js](https://www.npmjs.com/package/harper.js) 3.2.0 | Spelling and grammar check | Apache-2.0 |
| [qrcode-generator](https://www.npmjs.com/package/qrcode-generator) 2.0.4 | QR codes of links | MIT |
| [y-codemirror.next](https://www.npmjs.com/package/y-codemirror.next) 0.3.6 | Connects CodeMirror to Yjs | MIT |
| [y-indexeddb](https://www.npmjs.com/package/y-indexeddb) 9.0.12 | Saves the document in the browser | MIT |
| [yjs](https://www.npmjs.com/package/yjs) 13.6.33 | Merging edits (CRDT) | MIT |
| [@cloudflare/workers-types](https://www.npmjs.com/package/@cloudflare/workers-types) 5.20261223.1 | Types | MIT OR Apache-2.0 |
| [@types/node](https://www.npmjs.com/package/@types/node) 22.20.8 | Types | MIT |
| [playwright-core](https://www.npmjs.com/package/playwright-core) 1.66.1 | Browser tests | Apache-2.0 |
| [typescript](https://www.npmjs.com/package/typescript) 7.1.2 | Type checking | Apache-2.0 |
| [vite](https://www.npmjs.com/package/vite) 8.4.6 | Building the site | MIT |
| [vite-plugin-pwa](https://www.npmjs.com/package/vite-plugin-pwa) 2.0.0 | Opening the site offline (uses Workbox), and installing it as an app | MIT |
| [vitest](https://www.npmjs.com/package/vitest) 5.1.2 | Unit tests | MIT |
| [wrangler](https://www.npmjs.com/package/wrangler) 4.177.0 | Running and deploying the server on Cloudflare | MIT OR Apache-2.0 |

The code was written with Claude Code, an AI coding assistant.
