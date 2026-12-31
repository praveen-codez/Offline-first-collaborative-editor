// Comments and tasks: what becomes of them when people could not see each other, and whether they stay on their words.
import { expect, test } from 'vitest'
import * as Y from 'yjs'
import { addCommit, commitsOf, restore } from '../core/commits.ts'
import { addToThread, placesOfThreads, startThread, threadsOf, type Who } from '../core/comments.ts'
import { notesOf, textOf } from '../core/doc.ts'
import { createOwnerKey } from '../core/owner.ts'
import { Person, swap } from './clashes/person.ts'
import { unexplained } from './unexplained.ts'

const asha: Who = { id: 'a', name: 'Asha' }
const ravi: Who = { id: 'r', name: 'Ravi' }
const meera: Who = { id: 'm', name: 'Meera' }
const TEXT = 'The bridge opens on Monday at nine. Bring water.'
const pair = () => {
  const one = new Person('Asha', 'x', undefined, true).splice(0, 0, TEXT)
  return [one, new Person('Ravi', 'x', one.send(), true)] as const
}
const about = (person: Person, words: string, comment = 'Is this right?') => {
  const at = person.text.indexOf(words)
  return startThread(person.recorder, asha, at, at + words.length, comment)!
}
const only = (person: Person) => threadsOf(person.doc)[0]!
/** The words a person's first thread is on, or null. */
const words = (person: Person) => {
  const place = placesOfThreads(person.doc, threadsOf(person.doc)).get(only(person).id)
  return place ? person.text.slice(place.from, place.to) : null
}

test('a comment is not an edit, and arrives with its words', () => {
  const [one, two] = pair()
  const notes = notesOf(one.doc).size
  about(one, 'on Monday')
  expect(notesOf(one.doc).size).toBe(notes)
  two.receive(one.send())
  expect(only(two)).toMatchObject({ closed: false, quote: 'on Monday', said: [{ name: 'Asha', texts: ['Is this right?'] }] })
  expect(words(two)).toBe('on Monday')
  expect(unexplained(two.doc)).toEqual([])
})

test('nothing is made of an empty comment, or of a thread that is not there', () => {
  const [one] = pair()
  expect(startThread(one.recorder, asha, 4, 4, 'Here')).toBeNull()
  expect(startThread(one.recorder, asha, 4, 10, '  ')).toBeNull()
  expect(addToThread(one.recorder, asha, '1:2', { kind: 'close' })).toBeNull()
  expect(threadsOf(one.doc)).toEqual([])
})

test('a reply that whoever closed the thread had not seen keeps it open', () => {
  const [one, two] = pair()
  const thread = about(one, 'on Monday')
  two.receive(one.send())
  addToThread(one.recorder, asha, thread, { kind: 'close' })
  addToThread(two.recorder, ravi, thread, { kind: 'reply', text: 'No, Tuesday' })
  swap(one, two)
  for (const person of [one, two]) {
    expect(only(person).closed).toBe(false)
    expect(only(person).said.map(({ texts }) => texts[0])).toEqual(['Is this right?', 'No, Tuesday'])
  }
  // Closed by someone who has seen the reply, it is closed.
  addToThread(one.recorder, asha, thread, { kind: 'close' })
  two.receive(one.send())
  expect(only(two).closed).toBe(true)
  addToThread(two.recorder, ravi, thread, { kind: 'reopen' })
  one.receive(two.send())
  expect(only(one).closed).toBe(false)
})

test('a task given to two people offline names both, until somebody chooses', () => {
  const [one, two] = pair()
  const thread = about(one, 'Bring water')
  two.receive(one.send())
  addToThread(one.recorder, asha, thread, { kind: 'assign', who: [ravi] })
  addToThread(two.recorder, ravi, thread, { kind: 'assign', who: [meera] })
  swap(one, two)
  expect(only(one).assigned).toEqual([meera, ravi])
  expect(only(two).assigned).toEqual([meera, ravi])
  addToThread(one.recorder, asha, thread, { kind: 'assign', who: [meera] })
  two.receive(one.send())
  expect(only(two).assigned).toEqual([meera])
})

test('people edit and remove their own comments, and some may remove any', () => {
  const [one, two] = pair()
  const thread = about(one, 'on Monday')
  addToThread(one.recorder, asha, thread, { kind: 'reply', text: 'Please check' })
  two.receive(one.send())
  addToThread(two.recorder, ravi, thread, { kind: 'edit', target: thread, text: 'Not mine to change' })
  addToThread(two.recorder, ravi, thread, { kind: 'remove', target: thread })
  expect(only(two).said[0]).toMatchObject({ texts: ['Is this right?'], removed: false })
  expect(threadsOf(two.doc, (by) => by === ravi.id)[0]!.said[0]).toMatchObject({ texts: [], removed: true })
  addToThread(one.recorder, asha, thread, { kind: 'edit', target: thread, text: 'Is the day right?' })
  two.receive(one.send())
  expect(only(two).said[0]).toMatchObject({ texts: ['Is the day right?'], edited: true })
  // With every part of it removed, the thread is not shown.
  for (const { id } of only(one).said) addToThread(one.recorder, asha, thread, { kind: 'remove', target: id })
  expect(threadsOf(one.doc)).toEqual([])
})

test('a comment changed on two devices keeps both texts', () => {
  const [one, two] = pair()
  const thread = about(one, 'on Monday')
  two.receive(one.send())
  addToThread(one.recorder, asha, thread, { kind: 'edit', target: thread, text: 'From the phone' })
  addToThread(two.recorder, asha, thread, { kind: 'edit', target: thread, text: 'From the laptop' })
  swap(one, two)
  expect([...only(one).said[0]!.texts].sort()).toEqual(['From the laptop', 'From the phone'])
  expect(only(two).said[0]!.texts).toEqual(only(one).said[0]!.texts)
})

test('it stays on its words while the text around and inside them changes', () => {
  const [one] = pair()
  about(one, 'on Monday')
  one.splice(0, 0, 'Note: ').replace('Monday', 'the first Monday')
  expect(words(one)).toBe('on the first Monday')
})

test('it stays on the version the owner picks', async () => {
  const [one, two] = pair()
  about(one, 'on Monday')
  two.receive(one.send())
  one.online = two.online = false
  one.replace('Monday', 'Tuesday')
  two.replace('Monday', 'Friday')
  swap(one, two)
  await one.pick('Sunday', await createOwnerKey())
  expect(words(one)).toContain('Sunday')
})

test('words that are gone are said to be gone, and found again if the same long quote is back once', () => {
  const [one] = pair()
  about(one, 'on Monday at nine')
  addCommit(one.recorder, 'as it was')
  one.replace('on Monday at nine', 'later')
  expect(words(one)).toBeNull()
  one.doc.transact(() => restore(textOf(one.doc), commitsOf(one.doc)[0]!.moment))
  one.recorder.closeNote()
  expect(words(one)).toBe('on Monday at nine')
})

test('a short quote is not looked for', () => {
  const [one] = pair()
  about(one, 'nine')
  one.replace('nine', 'ten').splice(0, 0, 'nine ')
  expect(words(one)).toBeNull()
})

test('entries that are not what they should be are passed over', () => {
  const [one] = pair()
  const thread = about(one, 'on Monday')
  const map = one.doc.getMap('comments')
  map.set('bad:1', null)
  map.set('bad:2', { kind: 'reply', thread })
  map.set('bad:3', { kind: 'assign', thread, by: 'a', name: 'A', time: 1, after: [], who: 'everyone' })
  map.set('bad:4', { kind: 'close', thread, by: 'a', name: 'A', time: 1, after: ['bad:4'] })
  expect(threadsOf(one.doc)).toHaveLength(1)
  expect(only(one).said).toHaveLength(1)
  expect(Y.encodeStateAsUpdate(one.doc).length).toBeGreaterThan(0)
})
