// Branches: a branch is a copy that people edit apart from the others, however good their connection is.
import { expect, test } from 'vitest'
import * as Y from 'yjs'
import { cleanBranchName, readPlace } from '../core/branches.ts'
import { addCommit, commitsOf } from '../core/commits.ts'
import { notesOf } from '../core/doc.ts'
import { checkPick, createOwnerKey } from '../core/owner.ts'
import { Person, swap } from './clashes/person.ts'

const B1 = 'aaaaaaaaaaaa'
const B2 = 'bbbbbbbbbbbb'
const key = await createOwnerKey()
/** Everyone here is online all the time. */
const main = (text: string) => new Person('Owner', key.docId, undefined, true).splice(0, 0, text)
const on = (branch: string, name: string, from: Person) => new Person(name, key.docId, from.send(), true, branch)
const see = async (person: Person) => (await person.clashes()).map(({ versions }) => versions.map((v) => `${v.author}: ${v.text}`).join(' | '))

test('different words on two branches merge without a clash', async () => {
  const owner = main('five red boats')
  const asha = on(B1, 'Asha', owner)
  asha.replace('five', 'six')
  owner.replace('boats', 'ships')
  swap(asha, owner)
  expect([asha.text, await see(asha)]).toEqual(['six red ships', []])
})

test('the same word on two branches clashes, though everyone was online', async () => {
  const owner = main('five boats')
  const [asha, ravi] = [on(B1, 'Asha', owner), on(B2, 'Ravi', owner)]
  asha.replace('five', 'six')
  ravi.replace('five', 'seven')
  swap(asha, ravi)
  expect(await see(asha)).toEqual(['Asha: six | Ravi: seven'])
  expect(await see(ravi)).toEqual(await see(asha))
})

test('two people online on one branch do not clash, as on main', async () => {
  const owner = main('five boats')
  const [asha, ravi] = [on(B1, 'Asha', owner), on(B1, 'Ravi', owner)]
  asha.replace('five', 'six')
  ravi.replace('five', 'seven')
  swap(asha, ravi)
  expect(await see(asha)).toEqual([])
})

test('after an update, only what is new can clash', async () => {
  const owner = main('five red boats')
  const asha = on(B1, 'Asha', owner)
  owner.replace('five', 'six')
  asha.receive(owner.send())
  asha.replace('six', 'seven') // seen, so newer
  owner.replace('red', 'blue')
  asha.receive(owner.send())
  expect([asha.text, await see(asha)]).toEqual(['seven blue boats', []])
  owner.replace('six', 'eight')
  asha.receive(owner.send())
  expect(await see(asha)).toEqual(['Asha: seven | Owner: eight'])
})

test('a pick on a branch settles the clash there, and main is not touched', async () => {
  const owner = main('five boats')
  const asha = on(B1, 'Asha', owner)
  const ownerThere = on(B1, 'Owner', owner)
  asha.replace('five', 'six')
  owner.replace('five', 'seven')
  asha.receive(owner.send())
  swap(asha, ownerThere)
  expect(await ownerThere.pick('six', key)).toBe(true)
  swap(asha, ownerThere)
  expect([asha.text, await see(asha), owner.text]).toEqual(['six boats', [], 'seven boats'])
  owner.receive(asha.send())
  expect([owner.text, await see(owner)]).toEqual(['six boats', []])
})

test('a pick says which branch it was made on, and older picks stay valid', async () => {
  for (const branch of ['', B1]) {
    const owner = main('five boats')
    const [asha, ravi] = ['Asha', 'Ravi'].map((name) => new Person(name, key.docId, owner.send(), false, branch)) as [Person, Person]
    asha.replace('five', 'six')
    ravi.replace('five', 'seven')
    swap(asha, ravi)
    await asha.pick('six', key)
    const pick = [...notesOf(asha.doc).values()].find(({ sig }) => sig)!
    expect('branch' in pick).toBe(!!branch) // without one, notes and signatures are exactly as before
    expect(await checkPick(key.docId, pick, 'six')).toBe(true)
    expect(await checkPick(key.docId, { ...pick, branch: B2 }, 'six')).toBe(false)
  }
})

test('commits travel with a branch, and say where they were made', () => {
  const owner = main('five boats')
  const first = addCommit(owner.recorder, 'first')
  const asha = on(B1, 'Asha', owner)
  addCommit(asha.replace('five', 'six').recorder, 'six')
  owner.receive(asha.send())
  expect(commitsOf(owner.doc).map(({ message, branch, parents }) => [message, branch, parents])).toEqual([['first', undefined, []], ['six', B1, [first]]])
})

test('the unfinished note of each branch is kept apart', () => {
  const kept = new Map<string, string>()
  const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) }
  const people = ['', B1].map((branch) => new Person('Asha', key.docId, undefined, true, branch, storage).splice(0, 0, 'x'))
  expect(people.length && [...kept.keys()].sort()).toEqual([`open-note:${key.docId}`, `open-note:${key.docId}/${B1}`])
})

test('links and names', () => {
  const doc = 'ab'.repeat(16)
  expect(readPlace(doc)).toEqual({ docId: doc, branch: '' })
  expect(readPlace(`${doc}/${B1}`)).toEqual({ docId: doc, branch: B1 })
  for (const bad of ['', `${doc}/`, `${doc}/xyz`, `${doc}/${B1}/more`, B1]) expect(readPlace(bad)).toBe(null)
  expect(cleanBranchName('  new \n\u202e plan ')).toBe('new plan')
  expect(cleanBranchName(' \n ')).toBe('')
})

test('a person apart on a branch sees the same clashes as a person offline', async () => {
  // Every random run also exists as `rounds.ts <runs> <seed> branches` and `fuzz.ts <runs> <seed> branches`.
  const outcomes = await Promise.all(
    [true, false].map(async (branches) => {
      const owner = main('five red boats')
      owner.doc.clientID = 1
      const people = ['Asha', 'Ravi'].map((name, i) => {
        const person = new Person(name, key.docId, owner.send(), branches, branches ? [B1, B2][i] : '')
        person.doc.clientID = 10 + i
        return person
      }) as [Person, Person]
      people[0].replace('five red', 'six')
      people[1].replace('red', 'blue')
      swap(...people)
      return { text: people[0].text, clashes: await people[0].clashes(), state: Y.encodeStateVector(people[0].doc).length }
    }),
  )
  expect(outcomes[0]).toEqual(outcomes[1])
})
