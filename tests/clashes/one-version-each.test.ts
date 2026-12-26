// Typing is sent at every pause, so one phrase can be several notes. It must still be shown as one version.
import { expect, test } from 'vitest'
import { textOf } from '../../core/doc.ts'
import { Person, randomFrom, swap } from './person.ts'

const shown = async (person: Person) =>
  (await person.clashes()).map((clash) => clash.versions.map((v) => `${v.author}: ${v.text}`))

function start(text: string) {
  const owner = new Person('Owner', 'x', undefined, true)
  textOf(owner.doc).insert(0, text)
  const ichigo = new Person('Ichigo', 'x', owner.send(), false)
  const praveen = new Person('Praveen', 'x', owner.send(), true)
  return { ichigo, praveen }
}

test('a phrase typed with pauses is one version', async () => {
  // Every way of pausing once, twice or not at all.
  const phrase = 'Hakka no togame'
  for (let first = 1; first < phrase.length; first++) {
    for (let second = first; second < phrase.length; second++) {
      const { ichigo, praveen } = start('Bankai Zangetsu')
      ichigo.replace('Zangetsu', 'Minazukiii')
      praveen.replace('Zangetsu', phrase.slice(0, first))
      praveen.send()
      praveen.splice(praveen.text.length, 0, phrase.slice(first, second))
      praveen.send()
      praveen.splice(praveen.text.length, 0, phrase.slice(second))
      swap(ichigo, praveen)
      const expected = [['Ichigo: Minazukiii', `Praveen: ${phrase}`]]
      expect(await shown(praveen), `pauses at ${first} and ${second}`).toEqual(expected)
      expect(await shown(ichigo)).toEqual(expected)
    }
  }
})

test('two separate words changed one after the other are one version', async () => {
  const { ichigo, praveen } = start('one two three')
  ichigo.replace('one two three', 'none')
  praveen.replace('one', '1')
  praveen.send()
  praveen.replace('three', '3')
  swap(ichigo, praveen)
  expect(await shown(praveen)).toEqual([['Ichigo: none', 'Praveen: 1 two 3']])
})

test('random typing with pauses never lists one person twice', async () => {
  const pieces = ['a', 'to', 'game', ' ', ' no ', '7', ', ']
  for (let run = 0; run < 400; run++) {
    const random = randomFrom(run)
    const upTo = (n: number) => Math.floor(random() * n)
    const { ichigo, praveen } = start('Bankai Zangetsu is here')
    for (const person of [ichigo, praveen]) {
      for (let step = 1 + upTo(6); step > 0; step--) {
        const at = upTo(person.text.length + 1)
        person.splice(at, Math.min(upTo(9), person.text.length - at), pieces[upTo(pieces.length)]!)
        if (upTo(2)) person.send()
      }
    }
    swap(ichigo, praveen)
    for (const clash of await praveen.clashes()) {
      const authors = clash.versions.map((v) => v.author)
      expect(authors, `run ${run}: ${JSON.stringify(clash.versions)}`).toEqual([...new Set(authors)])
    }
  }
})
