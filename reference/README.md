# Reference prototype
Tested behaviour for `SPEC.md`. Plain JavaScript, written to be ported, not shipped as is.

- `npm install`, then `npm test`: named cases, random rounds, random edits and speed.
- `npm run server` in one terminal, then `npm run test:browser` in another: real Chrome against a local Durable Object. Set `CHROME` to a Chrome or Chromium path if Playwright has none installed.
- `node tests/restart.mjs write`, restart the server, then `node tests/restart.mjs read`: checks stored text.
