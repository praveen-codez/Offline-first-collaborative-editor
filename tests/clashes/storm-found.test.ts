// Bugs found by tests/server/storm.ts, each cut down to the smallest story that shows it.
import { expect, test } from 'vitest'
import { textOf } from '../../core/doc.ts'
import { createOwnerKey } from '../../core/owner.ts'
import { Person, swap } from './person.ts'

const shown = async (person: Person) =>
  (await person.clashes()).map((clash) => clash.versions.map((v) => `${v.author}: ${v.text}`).join(' | '))

function start(text: string, ...names: string[]) {
  const first = new Person('Owner', 'x', undefined, true)
  textOf(first.doc).insert(0, text)
  return names.map((name) => new Person(name, 'x', first.send()))
}

test('changing two neighbouring words does not glue them into one clash', async () => {
  const [asha, ravi] = start('ten red boats', 'Asha', 'Ravi') as [Person, Person]
  asha.replace('red', 'blue').replace('boats', 'ships')
  ravi.replace('red', 'green')
  swap(asha, ravi)
  expect(await shown(asha)).toEqual(['Asha: blue | Ravi: green'])
  expect(await shown(ravi)).toEqual(['Asha: blue | Ravi: green'])
  expect(asha.text.endsWith(' ships')).toBe(true)
})
test('a phrase replaced in one go is still one version', async () => {
  const [asha, ravi] = start('ten red boats', 'Asha', 'Ravi') as [Person, Person]
  asha.replace('red boats', 'blue ships')
  ravi.replace('red', 'green')
  swap(asha, ravi)
  expect(await shown(asha)).toEqual(['Asha: blue ships | Ravi: green boats'])
})
test('someone who is still typing when the other version arrives keeps one clean version', async () => {
  // Yjs orders simultaneous edits by random client IDs, so try many times.
  for (let run = 0; run < 40; run++) {
    const [asha, ravi] = start('five boats', 'Asha', 'Ravi') as [Person, Person]
    ravi.replace('boats', 'ship')
    asha.online = true
    asha.replace('boats', 'ca')
    asha.recorder.isAware = () => false // the box has not appeared yet
    swap(asha, ravi)
    asha.splice(asha.text.indexOf('ca') + 2, 0, 'no')
    swap(asha, ravi)
    asha.splice(asha.text.indexOf('cano') + 4, 0, 'es')
    swap(asha, ravi)
    expect(await shown(ravi), `run ${run}`).toEqual(['Asha: canoes | Ravi: ship'])
    expect(await shown(asha)).toEqual(['Asha: canoes | Ravi: ship'])
  }
})
test('a pick made while someone was still typing does not mix up their version', async () => {
  for (let run = 0; run < 40; run++) {
    const key = await createOwnerKey()
    const owner = new Person('Owner', key.docId, undefined, true)
    textOf(owner.doc).insert(0, 'five boats')
    const [asha, ravi] = ['Asha', 'Ravi'].map((name) => new Person(name, key.docId, owner.send())) as [Person, Person]
    asha.replace('boats', 'ca')
    ravi.replace('boats', 'ship')
    asha.recorder.isAware = () => false
    swap(asha, ravi)
    swap(ravi, owner)
    asha.splice(asha.text.indexOf('ca') + 2, 0, 'noes') // still typing, as the owner picks
    await owner.pick('raft', key)
    swap(asha, owner)
    expect(await shown(owner), `run ${run}`).toEqual(['Asha: canoes | Owner: raft'])
  }
})
test('a pick that arrives while others are being checked is not taken for a fake', async () => {
  const key = await createOwnerKey()
  const owner = new Person('Owner', key.docId, undefined, true)
  textOf(owner.doc).insert(0, 'one two')
  const [asha, ravi] = ['Asha', 'Ravi'].map((name) => new Person(name, key.docId, owner.send())) as [Person, Person]
  asha.replace('one', '1').replace('two', '2')
  ravi.replace('one', 'uno').replace('two', 'dos')
  for (const other of [ravi, owner, ravi]) swap(asha, other)
  await owner.pick('first', key)
  asha.receive(owner.send())
  await owner.pick('second', key)
  const checking = asha.clashes()
  asha.receive(owner.send())
  expect(await checking).toEqual([])
})

test('text retyped after clearing the page does not widen a later clash', async () => {
  const owner = new Person('Owner', 'x', undefined, true)
  textOf(owner.doc).insert(0, 'some old words here')
  owner.send()
  owner.splice(0, 19, '')
  owner.send()
  owner.splice(0, 0, 'Boats: 5')
  const asha = new Person('Asha', 'x', owner.send(), false)
  const ravi = new Person('Ravi', 'x', owner.send(), false)
  asha.replace('5', '6')
  ravi.replace('5', '7')
  swap(asha, ravi)
  const [clash, ...others] = await asha.clashes()
  expect(clash!.versions.map((v) => `${v.author}: ${v.text}`)).toEqual(['Asha: 6', 'Ravi: 7'])
  expect(others).toEqual([])
})

test('a letter someone else deleted does not come back when its author writes the word anew', async () => {
  for (let run = 0; run < 40; run++) {
    const [asha, ravi, meera] = start('five boats', 'Asha', 'Ravi', 'Meera') as [Person, Person, Person]
    ravi.replace('boats', 'ship')
    asha.replace('boats', 'I')
    asha.recorder.isAware = () => false // the box has not appeared yet
    swap(asha, ravi)
    swap(asha, meera)
    asha.splice(asha.text.indexOf('I') + 1, 0, 'gxyz')
    meera.replace('I', '')
    swap(asha, meera)
    asha.replace('gxyz', 'In')
    swap(asha, ravi)
    const versions = (await ravi.clashes()).flatMap((clash) => clash.versions)
    expect(versions.find((v) => v.author === 'Asha')?.text, `run ${run}`).toBe('In')
  }
})
test('changing words that two people had made the same is not a clash with them', async () => {
  const [asha, ravi, meera] = start('five boats', 'Asha', 'Ravi', 'Meera') as [Person, Person, Person]
  ravi.replace('boats', 'ships')
  meera.replace('boats', 'ships')
  swap(asha, ravi)
  swap(asha, meera)
  expect((await asha.clashes())[0]!.duplicates).not.toBeNull()
  asha.replace('shipsships', 'canoes') // before the extra copy was removed, and before the word was locked
  swap(asha, ravi)
  swap(asha, meera)
  for (const person of [asha, ravi, meera]) expect(await shown(person)).toEqual([])
  expect(asha.text).toBe('five canoes')
})
