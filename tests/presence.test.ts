// What others are told about a person's cursor and unsent letters, and where that is drawn.
import { expect, test } from 'vitest'
import * as Y from 'yjs'
import { createDoc, textOf } from '../core/doc.ts'
import { describePresence, drawPresence, packPresence, readPresence, startOfLetter, type Presence, type Unsent } from '../core/presence.ts'
import { randomFrom } from './clashes/person.ts'

/** Two copies of a document. `unsent` follows what Asha has typed since the last send. */
function pair(start: string) {
  const [asha, ravi] = [createDoc(), createDoc()]
  const unsent: Unsent = { from: 0, removed: [] }
  asha.on('afterTransaction', (tr: Y.Transaction) => {
    if (tr.local) for (const [c, runs] of tr.deleteSet.clients) for (const { clock, len } of runs) unsent.removed.push([c, clock, len])
  })
  const send = () => {
    Y.applyUpdate(ravi, Y.encodeStateAsUpdate(asha))
    unsent.from = Y.getState(asha.store, asha.clientID)
    unsent.removed = []
  }
  textOf(asha).insert(0, start)
  send()
  const tell = (head: number, anchor = head): Presence => describePresence(asha, 'Asha', unsent, { anchor, head })
  return { asha: textOf(asha), ravi: textOf(ravi), raviDoc: ravi, send, tell }
}

/** The other screen as text: [added], {removed} and | for the cursor. */
function screen(doc: Y.Doc, presence: Presence): string {
  const { head, added, removed } = drawPresence(doc, presence)
  const text = textOf(doc).toString()
  let shown = ''
  for (let i = 0; i <= text.length; i++) {
    for (const { at, text: letters, caret } of added) {
      if (at === i) shown += `[${caret === null ? letters : `${letters.slice(0, caret)}|${letters.slice(caret)}`}]`
    }
    if (head === i && !added.some(({ caret }) => caret !== null)) shown += '|'
    if (i < text.length) shown += removed.some(({ from, to }) => i >= from && i < to) ? `{${text[i]}}` : text[i]
  }
  return shown
}

test('unsent letters show with the cursor among them', () => {
  const { asha, raviDoc, tell } = pair('five boats')
  asha.insert(4, ' old')
  expect(screen(raviDoc, tell(8))).toBe('five[ old|] boats')
  expect(screen(raviDoc, tell(6))).toBe('five[ o|ld] boats')
  expect(screen(raviDoc, tell(13))).toBe('five[ old] boat|s')
})
test('unsent deletions and replacements show', () => {
  const { asha, raviDoc, tell } = pair('five boats')
  asha.delete(0, 4)
  asha.insert(0, 'six')
  expect(screen(raviDoc, tell(3))).toMatch(/^(\[six\|\]\{f\}\{i\}\{v\}\{e\}|\{f\}\{i\}\{v\}\{e\}\[six\|\]) boats$/)
})
test('letters that have arrived are not drawn twice', () => {
  const { asha, ravi, raviDoc, send, tell } = pair('boats')
  asha.insert(5, ' now')
  const before = tell(9)
  send()
  expect(screen(raviDoc, before)).toBe('boats now|')
  expect(ravi.toString()).toBe('boats now')
})
test("another person's typing moves the place along", () => {
  const { asha, ravi, raviDoc, tell } = pair('boats')
  asha.insert(5, '!')
  const told = tell(6)
  ravi.insert(0, 'my ')
  expect(screen(raviDoc, told)).toBe('my boats[!|]')
})
test('a selection is drawn in either direction', () => {
  const { raviDoc, tell } = pair('five boats')
  expect(drawPresence(raviDoc, tell(4, 0)).selected).toEqual({ from: 0, to: 4 })
  expect(drawPresence(raviDoc, tell(0, 4)).selected).toEqual({ from: 0, to: 4 })
})
test('the drawing always reads the same as what the typist sees', () => {
  const random = randomFrom(5)
  for (let story = 0; story < 200; story++) {
    const { asha, raviDoc, send, tell } = pair('one two three')
    for (let i = 0; i < 12; i++) {
      const at = Math.floor(random() * (asha.length + 1))
      if (random() < 0.4 && asha.length > at) asha.delete(at, Math.min(asha.length - at, 1 + Math.floor(random() * 3)))
      else asha.insert(at, 'abc'.slice(Math.floor(random() * 3)))
      if (random() < 0.2) send()
      const head = Math.floor(random() * (asha.length + 1))
      const read = screen(raviDoc, tell(head)).replace(/\{.\}/g, '').replace(/[[\]]/g, '')
      const want = asha.toString()
      expect(read).toBe(`${want.slice(0, head)}|${want.slice(head)}`)
    }
  }
})
test('a message survives the trip, and damaged ones are refused', () => {
  const { asha, tell } = pair('boats')
  asha.insert(0, '🚣 ')
  expect(readPresence(packPresence(tell(1)))).toEqual(tell(1))
  const bad = (value: unknown) => readPresence(new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value)))
  expect(bad('{')).toBeNull()
  expect(bad(null)).toBeNull()
  expect(bad({ ...tell(0), name: 5 })).toBeNull()
  expect(bad({ ...tell(0), head: { after: ['x', 1], plus: 0 } })).toBeNull()
  expect(bad({ ...tell(0), added: [{ after: null, clock: -1, text: 'x' }] })).toBeNull()
  expect(bad({ ...tell(0), removed: [[1, 2]] })).toBeNull()
})
test('a cursor is never drawn inside a letter', () => {
  const text = 'a🚣b படகு'
  expect([0, 1, 2, 3, 4].map((at) => startOfLetter(text, at))).toEqual([0, 1, 1, 3, 4])
  const end = text.length
  expect([end - 1, end].map((at) => startOfLetter(text, at))).toEqual([end - 2, end]) // the vowel sign belongs to its letter
})
