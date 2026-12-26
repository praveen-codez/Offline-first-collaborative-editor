// Only a valid owner pick closes a clash, even when some people are online. The prototype never tested that mix.
import { expect, test } from 'vitest'
import { notesOf, textOf, typedText } from '../../core/doc.ts'
import { createOwnerKey } from '../../core/owner.ts'
import { Person, randomFrom, swap } from './person.ts'

function openClash() {
  const owner = new Person('Owner', 'x', undefined, true)
  textOf(owner.doc).insert(0, 'Boats: 5')
  const [pc, phone] = [new Person('PC', 'x', owner.send(), false), new Person('Phone', 'x', owner.send(), true)]
  pc.replace('5', '7')
  phone.replace('5', '8')
  for (const other of [phone, owner, phone]) swap(pc, other)
  return { owner, pc, phone }
}

test('one person offline and one online is a clash', async () => {
  const { owner } = openClash()
  expect((await owner.clashes())[0]?.versions.map((v) => v.author + v.text)).toEqual(['PC7', 'Phone8'])
})
test('typing on after reconnecting does not close it', async () => {
  const { pc, phone } = openClash()
  pc.online = true
  pc.splice(pc.text.length, 0, ' and more')
  swap(pc, phone)
  expect(await phone.clashes()).toHaveLength(1)
  expect(await pc.clashes()).toEqual(await phone.clashes())
})
test('new text beside an open clash stays out of it', async () => {
  for (const [side, typed] of [['end', ' and more'], ['end', 'x'], ['start', 'Hi. ']] as const) {
    const { owner, pc, phone } = openClash()
    pc.online = true
    const at = side === 'end' ? pc.text.length : 'Boats: '.length
    pc.splice(at, 0, typed)
    swap(pc, phone)
    pc.splice(side === 'end' ? pc.text.length : at + typed.length, 0, 'z') // carries on in a second note
    for (const other of [phone, owner, phone]) swap(pc, other)
    for (const person of [owner, pc, phone]) {
      const clashes = await person.clashes()
      expect(clashes.map((c) => c.versions.map((v) => v.author + v.text))).toEqual([['PC7', 'Phone8']])
      expect(clashes[0]!.merged).toHaveLength(2)
    }
  }
})
test('a pick keeps its place while others type on both sides', async () => {
  const key = await createOwnerKey()
  // Yjs orders simultaneous edits by random client IDs, so one run proves little.
  for (let run = 0; run < 60; run++) {
    const owner = new Person('Owner', key.docId, undefined, true)
    textOf(owner.doc).insert(0, 'Boats: 5')
    const [asha, ravi] = ['Asha', 'Ravi'].map((name) => new Person(name, key.docId, owner.send())) as [Person, Person]
    // Emoji are two characters to JavaScript, and must not be cut in half.
    const [first, second] = run % 2 ? ['6', '7'] : ['⛵🚤', '🚢']
    asha.replace('5', first)
    ravi.replace('5', second)
    for (const other of [ravi, owner, ravi]) swap(asha, other)
    asha.online = true
    asha.splice('Boats: '.length, 0, 'about ')
    asha.splice(asha.text.length, 0, ' here')
    expect(await owner.pick('seven', key)).toBe(true)
    swap(asha, owner)
    expect(owner.text, `run ${run}`).toBe('Boats: about seven here')
    expect(asha.text).toBe(owner.text)
    expect(await owner.clashes()).toEqual([])
    expect(allText(owner)).not.toContain('\ufffd') // what Yjs leaves when an emoji is cut in half
  }
})
/** Everything ever typed, including deleted text. */
function allText(person: Person): string {
  return [...notesOf(person.doc).values()].map((note) => typedText(person.doc, note)).join('')
}
test('nobody can close it by editing in or beside it online', async () => {
  for (let run = 0; run < 200; run++) {
    const random = randomFrom(run)
    const upTo = (n: number) => Math.floor(random() * n)
    const { owner, pc, phone } = openClash()
    const people = [owner, pc, phone]
    pc.online = true
    for (let step = 0; step < 12; step++) {
      const person = people[upTo(3)]!
      const at = 'Boats: '.length + upTo(person.text.length - 'Boats: '.length + 1)
      const length = random() < 0.4 ? Math.min(1, person.text.length - at) : 0
      person.splice(at, length, String.fromCharCode(97 + step) + (random() < 0.3 ? ' ' : ''))
      for (const other of people) if (other !== person) swap(person, other)
      expect(await owner.clashes(), `run ${run}, step ${step}: ${owner.text}`).not.toHaveLength(0)
    }
  }
})
test('the owner can choose "deleted" when nothing is left in the text', async () => {
  const key = await createOwnerKey()
  const owner = new Person('Owner', key.docId, undefined, true)
  textOf(owner.doc).insert(0, 'five boats')
  const [asha, ravi] = ['Asha', 'Ravi'].map((name) => new Person(name, key.docId, owner.send())) as [Person, Person]
  asha.replace('boats', '')
  ravi.replace('boats', 'boat')
  const shorter = new Person('Meera', key.docId, owner.send())
  shorter.splice('five boat'.length, 1, '') // only deletes, so merging leaves nothing
  for (const other of [shorter, owner, shorter]) swap(asha, other)
  const [clash] = await owner.clashes()
  expect(clash?.merged).toBe('')
  expect(clash?.versions.map((v) => `${v.author}: ${v.text}`)).toEqual(['Asha: ', 'Meera: boat'])

  expect(await owner.pick('', key)).toBe(true)
  expect(await owner.clashes()).toEqual([])
  for (const other of [asha, shorter]) {
    swap(owner, other)
    expect(await other.clashes()).toEqual([])
    expect(other.text).toBe('five ')
  }
  // Someone who had not seen the pick still clashes with it.
  swap(ravi, owner)
  expect((await owner.clashes())[0]?.versions.map((v) => `${v.author}: ${v.text}`)).toEqual(['Owner: ', 'Ravi: boat'])
})
