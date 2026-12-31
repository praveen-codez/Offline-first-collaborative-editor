import { expect, test } from 'vitest'
import { findClashes } from '../core/clashes.ts'
import { textOf } from '../core/doc.ts'
import { createOwnerKey } from '../core/owner.ts'
import { OwnerPolicy } from '../core/policy.ts'
import { originOf, runsAt, traceOf } from '../core/trace.ts'
import { Person, swap } from './clashes/person.ts'

const words = (person: Person, step: number) => runsAt(traceOf(person.doc), step).map((run) => run.text).join('')

async function clash() {
  const key = await createOwnerKey()
  const owner = new Person('Owner', key.docId, undefined, true)
  textOf(owner.doc).insert(0, 'Boats: 5')
  const [asha, ravi] = ['Asha', 'Ravi'].map((name) => new Person(name, key.docId, owner.send())) as [Person, Person]
  asha.replace('5', 'six')
  ravi.replace('5', 'seven')
  for (const other of [ravi, owner, ravi]) swap(asha, other)
  return { key, owner }
}

test('the last step of a replay is the document as it is, with its clashes', async () => {
  const { key, owner } = await clash()
  const settles = await new OwnerPolicy(owner.doc, key.docId).validPicks()
  const { notes } = traceOf(owner.doc)
  expect(words(owner, 0)).toBe('')
  expect(words(owner, 1)).toBe('Boats: 5')
  expect(words(owner, notes.length)).toBe(textOf(owner.doc).toString())
  expect(findClashes(owner.doc, settles, notes)).toEqual(findClashes(owner.doc, settles))
  expect(findClashes(owner.doc, settles, notes.slice(0, 1))).toEqual([])
})

test('formatting appears at the step that added it', () => {
  const person = new Person('Asha', 'x')
  person.splice(0, 0, 'plain words')
  person.send()
  textOf(person.doc).format(0, 5, { bold: true })
  person.send()
  const trace = traceOf(person.doc)
  const bold = (step: number) => runsAt(trace, step).filter((run) => run.attributes.bold).map((run) => run.text).join('')
  expect(bold(1)).toBe('')
  expect(bold(trace.notes.length)).toBe('plain')
  expect(originOf(trace, 0, 5, () => false).written).toEqual([{ author: 'Asha', text: 'plain' }])
})
