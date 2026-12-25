// The finder on a 10,000-word document with 1,000 notes, the size SPEC.md designs for.
import * as Y from 'yjs'
import { findClashes } from '../../core/clashes.ts'
import { notesOf, textOf } from '../../core/doc.ts'
import { Person } from './person.ts'

const LIMIT = 1000 // generous, so that a slow computer does not fail it; about 100 is normal
const writer = new Person('Z', 'x')
textOf(writer.doc).insert(0, Array.from({ length: 10_000 }, (_, i) => `word${i}`).join(' '))
const start = Y.encodeStateAsUpdate(writer.doc)
const people = Array.from({ length: 10 }, (_, i) => new Person(`P${i}`, 'x', start))
for (const [i, person] of people.entries()) {
  for (let round = 0; round < 100; round++) {
    const word = round < 50 ? round * 11 + 1 : 1000 + (round * 10 + i) * 3
    person.replace(` word${word} `, ` x${i}_${round} `).recorder.closeNote()
  }
}
const { doc } = people[0]!
for (const person of people.slice(1)) Y.applyUpdate(doc, person.send(), 'remote')
const began = performance.now()
const clashes = findClashes(doc, () => false).length
const ms = Math.round(performance.now() - began)
console.log({ notes: notesOf(doc).size, clashes, ms, KB: Math.round(Y.encodeStateAsUpdate(doc).length / 1024) })
process.exit(ms > LIMIT || !clashes ? 1 : 0)
