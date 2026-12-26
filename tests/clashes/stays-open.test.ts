// Only a valid owner pick closes a clash, even when some people are online. The prototype never tested that mix.
import { expect, test } from 'vitest'
import { textOf } from '../../core/doc.ts'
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
