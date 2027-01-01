// The real engine, to notice when a new version of harper.js behaves differently from what core/writing.ts expects.
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { startEngine } from '../web/writing-engine.ts'

// As a blob: harper's own reading of "file:" addresses fails on Windows. The site gives it an ordinary address.
const wasm = readFileSync(new URL('../node_modules/harper.js/dist/harper_wasm_bg.wasm', import.meta.url))
const engine = await startEngine(URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' })), 'Indian')

test('positions count like JavaScript strings, also after emoji', async () => {
  const text = '😀😀 teh boat'
  const [found] = await engine.check(text)
  expect([text.slice(found!.from, found!.to), found!.text, found!.suggestions[0]]).toEqual(['teh', 'teh', { kind: 'replace', text: 'the' }])
})

test('it finds spelling and grammar mistakes', async () => {
  const found = await engine.check('She go to the market. I will recieve it.')
  expect(found.map(({ text, suggestions }) => [text, suggestions[0]?.text])).toEqual([['go', 'goes'], ['recieve', 'receive']])
})
