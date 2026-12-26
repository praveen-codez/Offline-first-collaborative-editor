# Offline-first collaborative editor

Up to 10 people edit one document with rich text, with or without internet. Made for HackAstra problem statement 2.1.

- **Live site:** https://offline-editor.praveencodez.workers.dev
- **Demo with ten simulated people:** https://offline-editor.praveencodez.workers.dev/demo

## What it does

- Open a link, enter a name and type, or sign in with Google. Making a document needs sign-in once that is set up.
- The owner decides who may edit, only read, or not open a document at all, and can appoint co-owners. The server enforces it, and changes show on open pages at once.
- If someone loses the right to edit while offline, their changes are not lost: the owner sees them and accepts or rejects them.
- See who is here, their cursors, and their words as they type them.
- Headings, fonts, sizes, colours, highlighting, lists, checklists, quotes, code, links, pictures, alignment, find and replace, and saving as a web page, Markdown or PDF.
- Everything works offline, including closing the page and opening it again.
- After reconnecting, edits that fit together merge by themselves.
- If people changed the same words without seeing each other's change, and at least one of them was offline, everyone sees each version with its author's name. Nobody's version is silently dropped.
- Only the document's owner and co-owners can choose a version, or type a new one.
- The history lists every edit, including deleted text and versions that were not chosen.

## Try it in two minutes

1. Open the demo and choose **Run the demo**. Ten people edit, five of them go offline, and then they reconnect.
2. The page compares all ten copies and the server's with its own separate record of every edit, and shows the result.
3. Choose versions in Asha's window, or choose **Settle all clashes**.

With real devices:

1. Make a document on a laptop, choose **Copy link** and open the link on a phone.
2. Turn off the internet on both, and change the same word to different things.
3. Turn it on again. Both show both versions, and the laptop can choose.

## How it works

- **Merging** uses Yjs, a CRDT library: every copy that has received the same edits has the same text, in whatever order they arrived.
- **Clashes** are our own work. Yjs alone would turn "6" and "7" into "67". Each batch of edits carries a note of what its author had seen, so every browser can work out which edits were made without knowledge of each other. No clock times are used.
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
| `npm run test:access` | Sign-in and roles, against the server itself |
| `npm run test:demo` | The demo page in a real browser |
| `npm run backup` | Runs the last build on a laptop with no internet |

The browser tests use an installed Edge on Windows, or Chrome elsewhere. `CLAUDE.md` lists the other tests.

### Google sign-in

Without these two secrets the site works, but only with guests:

1. In the [Google Cloud console](https://console.cloud.google.com/auth/clients), make an OAuth client of type "Web application" with the redirect address `https://<your site>/auth/callback`.
2. Run `npx wrangler secret put GOOGLE_CLIENT_ID`, then `npx wrangler secret put GOOGLE_CLIENT_SECRET`, and paste each value when asked.

## Known limits

- At first anyone with the link can edit. While that is so, someone the owner removed can come back as a new guest.
- Someone who loses access keeps the text that was already on their device, and a viewer can copy what they read.
- Names in the history come from each person's page and are not verified.
- Invitations are not emailed. The owner sends the link.
- A guest who owns a document should save the spare key. If their browser data is cleared without it, its clashes can no longer be settled.
- Two people who are both online and type in the same word within the same second can still get mixed text. They see it at once and can fix it.
- If two people format the same words differently while offline, one format wins without asking. Words are never lost this way.
- There are no tables. Pictures are shrunk to about 200 KB each, and a document stops taking them at 8 MB.
- Tested in Edge, on Windows. Safari, Firefox and on-screen keyboards for Indian languages have not been tested systematically.

## Libraries used

| Library | Used for | Licence |
|---|---|---|
| [@codemirror/commands](https://www.npmjs.com/package/@codemirror/commands) 6.11.2 | Text editor: keys | MIT |
| [@codemirror/search](https://www.npmjs.com/package/@codemirror/search) 6.7.3 | Find and replace | MIT |
| [@codemirror/state](https://www.npmjs.com/package/@codemirror/state) 6.7.6 | Text editor | MIT |
| [@codemirror/view](https://www.npmjs.com/package/@codemirror/view) 6.44.5 | Text editor | MIT |
| [@fontsource-variable/atkinson-hyperlegible-next](https://www.npmjs.com/package/@fontsource-variable/atkinson-hyperlegible-next) 6.0.0 | Typeface | OFL-1.1 |
| [y-codemirror.next](https://www.npmjs.com/package/y-codemirror.next) 0.3.6 | Connects CodeMirror to Yjs | MIT |
| [y-indexeddb](https://www.npmjs.com/package/y-indexeddb) 9.0.12 | Saves the document in the browser | MIT |
| [yjs](https://www.npmjs.com/package/yjs) 13.6.33 | Merging edits (CRDT) | MIT |
| [@cloudflare/workers-types](https://www.npmjs.com/package/@cloudflare/workers-types) 5.20261223.1 | Types | MIT OR Apache-2.0 |
| [@types/node](https://www.npmjs.com/package/@types/node) 22.20.8 | Types | MIT |
| [playwright-core](https://www.npmjs.com/package/playwright-core) 1.66.1 | Browser tests | Apache-2.0 |
| [typescript](https://www.npmjs.com/package/typescript) 7.1.2 | Type checking | Apache-2.0 |
| [vite](https://www.npmjs.com/package/vite) 8.4.6 | Building the site | MIT |
| [vite-plugin-pwa](https://www.npmjs.com/package/vite-plugin-pwa) 2.0.0 | Opening the site offline (uses Workbox) | MIT |
| [vitest](https://www.npmjs.com/package/vitest) 5.1.2 | Unit tests | MIT |
| [wrangler](https://www.npmjs.com/package/wrangler) 4.177.0 | Running and deploying the server on Cloudflare | MIT OR Apache-2.0 |

The code was written with Claude Code, an AI coding assistant.
