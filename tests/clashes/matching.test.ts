// People who made the same change do not disagree: it is shown once, and the owner's page removes the extra copy.
import { expect, test } from 'vitest'
import { choices } from '../../core/clashes.ts'
import { textOf } from '../../core/doc.ts'
import { createOwnerKey } from '../../core/owner.ts'
import { Person, randomFrom, swap } from './person.ts'

const key = await createOwnerKey()

function world(text: string) {
  const owner = new Person('Owner', key.docId, undefined, true)
  textOf(owner.doc).insert(0, text)
  const [laptop, asha, ravi, meera] = ['Owner', 'Asha', 'Ravi', 'Meera'].map((n) => new Person(n, key.docId, owner.send(), n === 'Asha'))
  return { owner, laptop: laptop!, asha: asha!, ravi: ravi!, meera: meera! }
}
function syncAll(...people: Person[]): void {
  for (let round = 0; round < 2; round++) for (const a of people) for (const b of people) if (a !== b) swap(a, b)
}
const see = async (p: Person) => (await p.clashes()).map((c) => choices(c).map((o) => `${o.authors.join(', ')}: ${o.text}`).join(' | '))

for (const [name, change] of Object.entries({
  'both add a letter': [(p: Person) => p.splice(6, 0, '2'), (p: Person) => p.splice(6, 0, '2')],
  'both retype the word': [(p: Person) => p.replace('Bankai', 'Bankai2'), (p: Person) => p.replace('Bankai', 'Bankai2')],
  'one adds, one retypes': [(p: Person) => p.splice(6, 0, '2'), (p: Person) => p.replace('Bankai', 'Bankai2')],
})) {
  test(`${name}: one version, then one copy`, async () => {
    const { owner, asha, ravi } = world('Bankai Hakla')
    change[0]!(asha)
    change[1]!(ravi)
    syncAll(owner, asha, ravi)
    expect(await see(ravi)).toEqual(['Asha, Ravi: Bankai2'])
    expect(await owner.tidy(key)).toBe(true)
    syncAll(owner, asha, ravi)
    for (const p of [owner, asha, ravi]) {
      expect(p.text).toBe('Bankai2 Hakla')
      expect(await p.clashes()).toEqual([])
    }
  })
}
test('two of the owner\'s devices tidying at once do not write it twice', async () => {
  const { owner, laptop, asha, ravi } = world('one two')
  for (const p of [asha, ravi]) p.splice(3, 0, ' and some more words')
  syncAll(owner, laptop, asha, ravi)
  expect(await Promise.all([owner.tidy(key), laptop.tidy(key)])).toEqual([true, true])
  syncAll(owner, laptop, asha, ravi)
  expect(owner.text).toBe('one and some more words two')
  expect(await see(laptop)).toEqual([])
})
test('anyone may delete the extra copy by hand, as nobody disagrees', async () => {
  const { owner, asha, ravi } = world('Bankai Hakla')
  for (const p of [asha, ravi]) p.splice(6, 0, '2')
  syncAll(owner, asha, ravi)
  asha.replace('Bankai22', 'Bankai2')
  syncAll(owner, asha, ravi)
  expect(owner.text).toBe('Bankai2 Hakla')
})
test('a third, different version is still a choice', async () => {
  const { owner, asha, ravi, meera } = world('Bankai Hakla')
  for (const p of [asha, ravi]) p.splice(6, 0, '2')
  meera.splice(6, 0, '3')
  syncAll(owner, asha, ravi)
  await owner.tidy(key)
  syncAll(owner, asha, ravi, meera)
  expect(await see(owner)).toEqual(['Meera: Bankai3 | Owner: Bankai2'])

  const early = world('Bankai Hakla')
  for (const p of [early.asha, early.ravi]) p.splice(6, 0, '2')
  early.meera.splice(6, 0, '3')
  syncAll(early.owner, early.asha, early.ravi, early.meera)
  expect(await see(early.owner)).toEqual(['Asha, Ravi: Bankai2 | Meera: Bankai3'])
  expect(await early.owner.tidy(key)).toBe(false)
})
test('capitals count as different', async () => {
  const { owner, asha, ravi } = world('Bankai Hakla')
  asha.replace('Bankai', 'Bankai2')
  ravi.replace('Bankai', 'bankai2')
  syncAll(owner, asha, ravi)
  expect(await see(owner)).toEqual(['Asha: Bankai2 | Ravi: bankai2'])
})
test('random matching edits always end as one copy, with both owner devices tidying', async () => {
  for (let run = 0; run < 150; run++) {
    const random = randomFrom(run)
    const upTo = (n: number) => Math.floor(random() * n)
    const start = 'There are 5 boats\nin the harbour'
    const { owner, laptop, asha, ravi } = world(start)
    const at = upTo(start.length + 1)
    const length = Math.min(upTo(9), start.length - at)
    const typed = ['x', 'new ', ' two words ', '\n', 'é7'][upTo(5)]!
    for (const p of [asha, ravi]) p.splice(at, length, typed)
    const wanted = asha.text
    syncAll(owner, laptop, asha, ravi)
    for (let i = 0; i < 5 && (await owner.clashes()).length; i++) {
      await Promise.all([owner.tidy(key), laptop.tidy(key)])
      syncAll(owner, laptop, asha, ravi)
    }
    for (const p of [owner, laptop, asha, ravi]) {
      expect(p.text, `run ${run}`).toBe(wanted)
      expect(await p.clashes(), `run ${run}`).toEqual([])
    }
  }
})
