// The rules of the writing check: what is checked, which findings are kept, and what a correction changes.
import { expect, test } from 'vitest'
import { createDoc, textOf } from '../core/doc.ts'
import { linesOf, PICTURE, runsOf, type Attributes } from '../core/format.ts'
import { changeFor, dialectFor, ignoreKey, paragraphsOf, problemsIn, type Finding, type Rules } from '../core/writing.ts'

type Part = string | [text: string, attributes: Attributes]
function paragraphs(...parts: Part[]) {
  const text = textOf(createDoc())
  for (const part of parts) {
    const [words, attributes] = typeof part === 'string' ? [part, {}] : part
    text.insert(text.length, words, { ...attributes })
  }
  return paragraphsOf(linesOf(runsOf(text)))
}
/** Finds every place of a word, as the engine would. */
const finds = (word: string, kind = 'Spelling') => (text: string): Finding[] =>
  [...text.matchAll(new RegExp(word, 'g'))].map(({ index }) => ({ from: index, to: index + word.length, text: word, kind, message: 'm', suggestions: [] }))
const none: Rules = { words: new Set(), names: [], ignored: new Set(), clashes: [], typing: null }
const places = (all: ReturnType<typeof paragraphs>, found: (text: string) => Finding[], rules: Partial<Rules> = {}) =>
  problemsIn(all, found, { ...none, ...rules }).map(({ from, to }) => `${from}-${to}`)

test('each line is checked on its own, and positions are of the whole text', () => {
  const all = paragraphs('teh boat\n\nand teh sea')
  expect(all.map(({ text }) => text)).toEqual(['teh boat', 'and teh sea'])
  expect(places(all, finds('teh'))).toEqual(['0-3', '14-17'])
})

test('a line that has not been checked yet has no findings', () => {
  expect(problemsIn(paragraphs('teh'), () => undefined, none)).toEqual([])
})

test('code blocks and lines without Latin letters are not checked', () => {
  expect(paragraphs('teh code', ['\n', { block: 'code' }], 'यह एक नाव है\n123 !\nwords').map(({ text }) => text)).toEqual(['words'])
})

test('code in a sentence, links, pictures and addresses are left alone', () => {
  const all = paragraphs(['teh', { mono: true }], ' ', ['teh', { link: 'https://a.b/' }], ' https://x.com/teh mail teh@b.co see teh.example.com ', PICTURE, 'teh end')
  const found = problemsIn(all, finds('teh'), none)
  expect(found.map(({ from }) => all[0]!.text.slice(from, from + 7))).toEqual(['teh end'])
})

test('words that are not in Latin letters are never marked', () => {
  expect(places(paragraphs('a नाव'), finds('नाव'))).toEqual([])
})

test('names of people in the document are not marked, also with an apostrophe', () => {
  const all = paragraphs("Praveen's boat and Kishore")
  expect(places(all, finds("Praveen's"), { names: ['Praveen Vignesh'] })).toEqual([])
  expect(places(all, finds('Kishore', 'Capitalization'), { names: ['kishore'] })).toEqual([])
  expect(places(all, finds('boat'), { names: ['Praveen'] })).toEqual(['10-14'])
})

test('an added word silences spelling, not grammar, whatever its capitals', () => {
  const all = paragraphs('Jayenge')
  expect(places(all, finds('Jayenge'), { words: new Set(['jayenge']) })).toEqual([])
  expect(places(all, finds('Jayenge', 'Typo'), { words: new Set(['jayenge']) })).toEqual([])
  expect(places(all, finds('Jayenge', 'Agreement'), { words: new Set(['jayenge']) })).toEqual(['0-7'])
})

test('advice about style and readability is not shown', () => {
  for (const kind of ['Style', 'Readability', 'Enhancement']) expect(places(paragraphs('teh'), finds('teh', kind))).toEqual([])
})

test('an ignored finding stays away wherever the same words come', () => {
  const all = paragraphs('teh\nteh')
  const [first] = problemsIn(all, finds('teh'), none)
  expect(places(all, finds('teh'), { ignored: new Set([ignoreKey(first!)]) })).toEqual([])
})

test('nothing touches an open clash, or the word being typed', () => {
  const all = paragraphs('teh teh teh')
  expect(places(all, finds('teh'), { clashes: [{ from: 3, to: 4 }] })).toEqual(['8-11'])
  expect(places(all, finds('teh'), { clashes: [{ from: 7, to: 7 }] })).toEqual(['0-3', '8-11'])
  expect(places(all, finds('teh'), { typing: 11 })).toEqual(['0-3', '4-7'])
})

test('a correction replaces, removes or adds after', () => {
  const at = { from: 4, to: 7 }
  expect(changeFor(at, { kind: 'replace', text: 'the' })).toEqual({ from: 4, to: 7, insert: 'the' })
  expect(changeFor(at, { kind: 'remove', text: '' })).toEqual({ from: 4, to: 7, insert: '' })
  expect(changeFor(at, { kind: 'after', text: ',' })).toEqual({ from: 7, to: 7, insert: ',' })
})

test("English follows the browser's language", () => {
  expect(['en-IN', 'en-GB', 'en-AU', 'en-CA', 'en-US', 'en', 'hi', 'en-NZ'].map(dialectFor)).toEqual(['Indian', 'British', 'Australian', 'Canadian', 'American', 'American', 'American', 'British'])
})
