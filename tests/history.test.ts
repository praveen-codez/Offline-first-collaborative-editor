import { expect, test } from 'vitest'
import { historyOf, type HistoryEntry } from '../core/history.ts'
import { textOf } from '../core/doc.ts'
import { createOwnerKey } from '../core/owner.ts'
import { OwnerPolicy } from '../core/policy.ts'
import { Person, swap } from './clashes/person.ts'

const line = (e: HistoryEntry) =>
  `${e.author}${e.settled ? ' settled' : ''} +${e.typed.join('…')} -${e.removed.map((r) => `${r.author}:${r.text}`).join('…')}`
const history = async (person: Person, docId: string, join = true) =>
  historyOf(person.doc, await new OwnerPolicy(person.doc, docId).validPicks(), join).map(line)

async function clash() {
  const key = await createOwnerKey()
  const owner = new Person('Owner', key.docId, undefined, true)
  textOf(owner.doc).insert(0, 'Boats: 5')
  const [asha, ravi] = ['Asha', 'Ravi'].map((name) => new Person(name, key.docId, owner.send())) as [Person, Person]
  asha.replace('5', 'six')
  ravi.replace('5', 'seven')
  for (const other of [ravi, owner, ravi]) swap(asha, other)
  return { key, owner, asha, ravi }
}

test('versions the owner did not pick stay in the history', async () => {
  const { key, owner, asha, ravi } = await clash()
  await owner.pick('seven', key)
  for (const other of [asha, ravi]) swap(owner, other)
  const list = await history(owner, key.docId)
  expect(list[0]).toBe('Owner +Boats: 5 -')
  expect(list.slice(1, 3).sort()).toEqual(['Asha +six -Owner:5', 'Ravi +seven -Owner:5'])
  expect(list[3]).toMatch(/^Owner settled \+seven -/)
  expect(list[3]).toContain('Asha:six')
  expect(list[3]).toContain('Ravi:seven')
  expect(await history(asha, key.docId)).toEqual(list)
  expect(await history(ravi, key.docId)).toEqual(list)
})
test('typing with pauses is one entry, and one note each without joining', async () => {
  const person = new Person('Asha', 'x')
  for (const part of ['Hakka no ', 'to', 'game']) {
    person.splice(person.text.length, 0, part)
    person.send()
  }
  expect(await history(person, 'x')).toEqual(['Asha +Hakka no togame -'])
  expect(await history(person, 'x', false)).toEqual(['Asha +Hakka no  -', 'Asha +to -', 'Asha +game -'])
})
test('separate places are kept apart, and deleted typing is still there', async () => {
  const person = new Person('Asha', 'x')
  person.splice(0, 0, 'one two three')
  person.send()
  const other = new Person('Ravi', 'x', person.send())
  other.replace('one', '1').replace('three', 'gone').replace('gone', '')
  swap(person, other)
  expect(await history(person, 'x')).toEqual(['Asha +one two three -', 'Ravi +1…gone -Asha:one…Asha:three…Ravi:gone'])
})
test('a fake pick is not shown as one', async () => {
  const { key, owner, asha } = await clash()
  await asha.pick('six', await createOwnerKey())
  swap(asha, owner)
  expect((await history(owner, key.docId)).some((entry) => entry.includes('settled'))).toBe(false)
})
