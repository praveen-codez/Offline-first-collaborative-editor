// Commits: that they hold exactly the text and look they were made with, comparing them, and going back.
import { expect, test } from 'vitest'
import * as Y from 'yjs'
import { addCommit, BEFORE_ALL, changesBetween, commitsOf, hasUncommitted, newest, restore } from '../core/commits.ts'
import { notesOf, textOf } from '../core/doc.ts'
import { runsOf } from '../core/format.ts'
import { createOwnerKey } from '../core/owner.ts'
import { Person, randomFrom, swap } from './clashes/person.ts'
import { unexplained } from './unexplained.ts'

const start = (text: string, name = 'Asha') => new Person(name, 'x', undefined, true).splice(0, 0, text)
/** Every letter with its look. Yjs may cut text that looks the same into several runs. */
const looks = (person: Person) =>
  runsOf(textOf(person.doc)).flatMap(({ text, attributes }) => text.split('').map((letter) => `${letter}${JSON.stringify(Object.entries(attributes).sort())}`)).join('')
const changes = (person: Person, from: number | null, to: number | null) => {
  const at = (i: number | null) => (i === null ? null : commitsOf(person.doc)[i]!.moment)
  return changesBetween(person.doc, at(from), at(to)).map(({ kind, text, author }) => (kind === 'same' ? text : `[${kind} ${text} ${author}]`)).join('')
}
const goBack = (person: Person, index: number) => {
  const { moment } = commitsOf(person.doc)[index]!
  person.doc.transact(() => restore(textOf(person.doc), moment))
  person.recorder.closeNote()
}

test('a commit is not an edit, and follows the one before it', () => {
  const asha = start('five boats')
  expect(hasUncommitted(asha.doc)).toBe(true)
  const first = addCommit(asha.recorder, 'First draft')
  const notes = notesOf(asha.doc).size
  expect(hasUncommitted(asha.doc)).toBe(false)
  asha.replace('five', 'six')
  expect(hasUncommitted(asha.doc)).toBe(true)
  addCommit(asha.recorder, 'More boats')
  expect(commitsOf(asha.doc).map(({ message, author, parents }) => [message, author, parents])).toEqual([['First draft', 'Asha', []], ['More boats', 'Asha', [first]]])
  expect(notesOf(asha.doc).size).toBe(notes + 1)
  expect(unexplained(asha.doc)).toEqual([])
})

test('comparing shows what was added and removed, and who typed it', () => {
  const asha = start('five red boats')
  addCommit(asha.recorder, 'one')
  const ravi = new Person('Ravi', 'x', asha.send(), true)
  ravi.replace('red', 'blue').splice(0, 0, 'All ')
  ravi.recorder.closeNote()
  addCommit(ravi.recorder, 'two')
  asha.receive(ravi.send())
  expect(changes(asha, 0, 1)).toBe('[added All  Ravi]five [removed red Asha][added blue Ravi] boats')
  expect(changes(asha, 1, 0)).toBe('[removed All  Ravi]five [removed blue Ravi][added red Asha] boats')
  expect(changesBetween(asha.doc, BEFORE_ALL, null).map(({ kind }) => kind).every((kind) => kind === 'added')).toBe(true)
})

test('people who commit without seeing each other have two newest commits, which the next one joins', () => {
  const asha = start('five boats')
  addCommit(asha.recorder, 'base')
  const ravi = new Person('Ravi', 'x', asha.send())
  addCommit(asha.replace('five', '5').recorder, 'by Asha')
  addCommit(ravi.replace('boats', 'ships').recorder, 'by Ravi')
  swap(asha, ravi)
  expect(newest(commitsOf(asha.doc)).map(({ message }) => message).sort()).toEqual(['by Asha', 'by Ravi'])
  expect(hasUncommitted(asha.doc)).toBe(true)
  addCommit(asha.recorder, 'both')
  swap(asha, ravi)
  expect(commitsOf(ravi.doc)).toEqual(commitsOf(asha.doc))
  expect(commitsOf(ravi.doc).at(-1)!.parents).toHaveLength(2)
})

test('going back is an ordinary edit that brings back text, look, pictures and Hindi', () => {
  const asha = start('नमस्ते दुनिया 👩‍👩‍👧 end\nsecond line\n')
  const text = textOf(asha.doc)
  text.format(0, 6, { bold: true })
  text.format(text.toString().indexOf('\n'), 1, { block: 'h1' })
  text.insert(text.length, '\ufffc', { image: 'data:image/png;base64,AAAA', alt: 'boat' })
  addCommit(asha.recorder, 'good')
  const [then, before] = [looks(asha), asha.text]
  text.format(0, 6, { bold: null, italic: true })
  text.format(8, 3, { color: '#b0201f' })
  text.delete(3, text.length - 8)
  text.insert(2, 'new 🎉 words')
  addCommit(asha.recorder, 'bad')
  const bad = asha.text
  goBack(asha, 0)
  expect(asha.text).toBe(before)
  expect(looks(asha)).toBe(then)
  expect(unexplained(asha.doc)).toEqual([])
  expect(changesBetween(asha.doc, commitsOf(asha.doc)[0]!.moment, null).every(({ kind }) => kind === 'same')).toBe(true)
  goBack(asha, 1)
  expect(asha.text).toBe(bad)
  const ravi = new Person('Ravi', 'x', asha.send())
  expect(looks(ravi)).toBe(looks(asha))
})

test('going back clashes with an offline change to the same words, and nothing is lost', async () => {
  const asha = start('five boats')
  addCommit(asha.recorder, 'five')
  asha.replace('five', 'six')
  const ravi = new Person('Ravi', 'x', asha.send())
  ravi.replace('six', 'seven')
  goBack(asha, 0)
  swap(asha, ravi)
  const [clash] = await asha.clashes()
  expect(clash!.versions.map((v) => `${v.author}: ${v.text}`)).toEqual(['Asha: five', 'Ravi: seven'])
})

test('a pick that types the same words again does not look like a change', async () => {
  const key = await createOwnerKey()
  const owner = new Person('Owner', key.docId, undefined, true).splice(0, 0, 'five boats')
  const [asha, ravi] = ['Asha', 'Ravi'].map((name) => new Person(name, key.docId, owner.send())) as [Person, Person]
  addCommit(asha.replace('five', 'six').recorder, 'six')
  ravi.replace('five', 'seven')
  swap(asha, ravi)
  swap(ravi, owner)
  await owner.pick('six', key)
  expect(owner.text).toBe('six boats')
  expect(changes(owner, 0, null)).toBe('six boats')
})

test('damaged or made-up commits are ignored', () => {
  const asha = start('five boats')
  const good = addCommit(asha.recorder, 'good')
  const [snapshot, map] = [Y.encodeSnapshot(Y.snapshot(asha.doc)), asha.doc.getMap('commits')]
  map.set('a', null)
  map.set('b', { message: 5 })
  map.set('c', { message: 'x', author: 'y', kind: 'commit', parents: [], snapshot: new Uint8Array([250, 250, 250]) })
  map.set('d', { message: 'x', author: 'y', kind: 'other', parents: [], snapshot })
  map.set('e', { message: 'loop', author: 'y', kind: 'commit', parents: ['f', 'gone', 7], snapshot })
  map.set('f', { message: 'loop', author: 'y', kind: 'commit', parents: ['e'], snapshot })
  expect(commitsOf(asha.doc).map(({ id }) => id).sort()).toEqual([good, 'e', 'f'].sort())
})

test('any commit can be reached again after random typing, formatting and syncing', () => {
  const random = randomFrom(7)
  const upTo = (n: number) => Math.floor(random() * n)
  for (let run = 0; run < 60; run++) {
    const asha = start('one two three\nfour five')
    const people = [asha, new Person('Ravi', 'x', asha.send(), true)]
    const kept = new Map<string, string>()
    for (let i = 0; i < 40; i++) {
      const person = people[upTo(2)]!
      const text = textOf(person.doc)
      // As in the editor, never between the halves of an emoji: Yjs would replace both for good.
      const place = (index: number) => (/[\udc00-\udfff]/.test(text.toString()[index] ?? '') ? index + 1 : index)
      const at = place(upTo(text.length + 1))
      const length = place(Math.min(at + upTo(6), text.length)) - at
      const action = upTo(10)
      if (action < 4) text.insert(at, ['boat ', '🎉', 'की', '\n', 'x'][upTo(5)]!, random() < 0.3 ? { bold: true } : {})
      else if (action < 6) text.delete(at, length)
      else if (action < 7) text.format(at, length, { bold: random() < 0.5 ? true : null, size: 20 })
      else if (action < 8) swap(people[0]!, people[1]!)
      else kept.set(addCommit(person.recorder, `${i}`), looks(person))
    }
    swap(people[0]!, people[1]!)
    for (const person of people) {
      commitsOf(person.doc).forEach(({ id }, index) => {
        goBack(person, index)
        expect(looks(person), `run ${run}`).toBe(kept.get(id))
      })
      expect(unexplained(person.doc)).toEqual([])
    }
  }
})
