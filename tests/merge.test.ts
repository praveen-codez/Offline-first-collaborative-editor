// Merging a branch: tried out in a preview, settled there, and then done in one step.
import { expect, test } from 'vitest'
import { commitsOf, hasUncommitted, newest, restore } from '../core/commits.ts'
import { textOf, typedText, notesOf } from '../core/doc.ts'
import { MergePreview } from '../core/merge.ts'
import { createOwnerKey } from '../core/owner.ts'
import { OwnerPolicy } from '../core/policy.ts'
import { Person, randomFrom, swap } from './clashes/person.ts'
import { unexplained } from './unexplained.ts'

const key = await createOwnerKey()
const PLAN = { id: 'aaaaaaaaaaaa', name: 'Plan B' }
const main = (text: string) => new Person('Owner', key.docId, undefined, true).splice(0, 0, text)
const on = (name: string, from: Person, branch = PLAN.id) => new Person(name, key.docId, from.send(), true, branch)
const start = (owner: Person, source: Person, from = PLAN) => {
  const preview = new MergePreview({ into: owner.recorder, docId: key.docId, from, source: source.send() })
  const policy = new OwnerPolicy(preview.doc, key.docId)
  const find = async () => (await policy.clashes())[0]
  return {
    preview,
    see: async () => (await policy.clashes()).map(({ versions }) => versions.map((v) => `${v.author}: ${v.text}`).join(' | ')),
    pick: (text: string) => preview.recorder.pick(find, text, key),
    policy,
  }
}
const shown = (preview: MergePreview) => preview.changes().map(({ kind, text, author }) => (kind === 'same' ? text : `[${kind} ${text} ${author}]`)).join('')

test('the preview shows what will change, and changes nothing', async () => {
  const owner = main('five red boats')
  const asha = on('Asha', owner)
  asha.replace('five', 'six')
  owner.replace('boats', 'ships')
  const { preview, see } = start(owner, asha)
  expect(await see()).toEqual([])
  expect(shown(preview)).toBe('[removed five Owner][added six Asha] red ships')
  expect([owner.text, asha.text]).toEqual(['five red ships', 'six red boats'])
  preview.finish()
  expect(owner.text).toBe('six red ships')
  expect(unexplained(owner.doc)).toEqual([])
})

test('a clash is settled in the preview, and the target only gets the outcome', async () => {
  const owner = main('five boats')
  const asha = on('Asha', owner)
  const ravi = new Person('Ravi', key.docId, owner.send(), true)
  asha.replace('five', 'six')
  owner.replace('five', 'seven')
  const { preview, see, pick } = start(owner, asha)
  expect(await see()).toEqual(['Asha: six | Owner: seven'])
  expect(await pick('six')).toBe(true)
  expect([await see(), owner.text]).toEqual([[], 'seven boats'])
  preview.finish()
  ravi.receive(owner.send())
  for (const person of [owner, ravi]) expect([person.text, await person.clashes()]).toEqual(['six boats', []])
  asha.receive(owner.send())
  expect([asha.text, await asha.clashes()]).toEqual(['six boats', []])
})

test('a merge commit has both sides as parents, and the target can go back to before it', () => {
  const owner = main('five boats')
  const asha = on('Asha', owner).replace('five', 'six')
  const { preview } = start(owner, asha)
  expect(preview.finish()).toBe('Before merging Plan B')
  const commits = commitsOf(owner.doc)
  expect(commits.map(({ message, kind, branch }) => [message, kind, branch])).toEqual([
    ...[['Before merging Plan B', 'commit', undefined], ['Plan B, as it was merged', 'commit', PLAN.id]].sort((x, y) => commits.findIndex((c) => c.message === x[0]) - commits.findIndex((c) => c.message === y[0])),
    ['Merged Plan B', 'merge', undefined],
  ])
  const merged = commits.at(-1)!
  expect(merged.parents.map((id) => commits.find((commit) => commit.id === id)!.message)).toEqual(['Before merging Plan B', 'Plan B, as it was merged'])
  expect([newest(commits).length, hasUncommitted(owner.doc)]).toEqual([1, false])
  owner.doc.transact(() => restore(textOf(owner.doc), commits.find(({ message }) => message.startsWith('Before'))!.moment))
  expect(owner.text).toBe('five boats')
})

test('merging again shows only what is new', async () => {
  const owner = main('five red boats')
  const asha = on('Asha', owner).replace('five', 'six')
  start(owner, asha).preview.finish()
  expect(start(owner, asha).preview.hasNews).toBe(false)
  asha.replace('red', 'blue')
  const { preview, see } = start(owner, asha)
  expect([preview.hasNews, await see(), shown(preview)]).toEqual([true, [], 'six [removed red Owner][added blue Asha] boats'])
  preview.finish()
  expect(owner.text).toBe('six blue boats')
})

test('changes that arrive on either side during the preview are seen first', async () => {
  const owner = main('five red boats')
  const asha = on('Asha', owner).replace('five', 'six')
  const { preview, see } = start(owner, asha)
  expect(await see()).toEqual([])
  owner.replace('five', 'seven')
  preview.takeTarget()
  expect(await see()).toEqual(['Asha: six | Owner: seven'])
  expect(preview.takeSource(asha.send())).toBe(false)
  asha.replace('red', 'blue')
  expect(preview.takeSource(asha.send())).toBe(true)
})

test('someone typing in the same words at the moment of the merge gives a clash, not a mix', async () => {
  for (const where of ['target', 'branch'] as const) {
    const owner = main('five boats')
    const asha = on('Asha', owner)
    const ravi = where === 'target' ? new Person('Ravi', key.docId, owner.send(), true) : on('Ravi', owner)
    asha.replace('five', 'six')
    if (where === 'branch') ravi.receive(asha.send())
    owner.replace('five', 'seven')
    if (where === 'target') ravi.receive(owner.send())
    const { preview, pick } = start(owner, asha)
    await pick('eight')
    ravi.replace(where === 'target' ? 'seven' : 'six', 'nine') // online, but it has not arrived yet
    preview.finish()
    swap(owner, ravi)
    expect((await owner.clashes()).map(({ versions }) => versions.map((v) => v.text).sort())).toEqual([['eight', 'nine']])
  }
})

test('pictures and formatting come along', () => {
  const owner = main('five boats\n')
  const asha = on('Asha', owner)
  textOf(asha.doc).format(0, 4, { bold: true })
  textOf(asha.doc).insert(4, '\ufffc', { image: 'data:image/png;base64,AAAA', alt: 'boat' })
  start(owner, asha).preview.finish()
  expect(textOf(owner.doc).toDelta()).toEqual(textOf(asha.doc).toDelta())
})

test('random work on main and two branches, merged again and again, loses and mixes nothing', async () => {
  const count = { merges: 0, picks: 0 }
  for (let run = 0; run < 60; run++) {
    const random = randomFrom(run + 500)
    const upTo = (n: number) => Math.floor(random() * n)
    const owner = main('There are 5 boats in the harbour.\nTwo of them leave today.')
    const places = [
      { from: null, people: [owner, new Person('Ravi', key.docId, owner.send(), true)] },
      ...['aaaaaaaaaaaa', 'bbbbbbbbbbbb'].map((id) => ({ from: { id, name: id[0]! }, people: ['Asha', 'Meera'].map((name) => on(name, owner, id)) })),
    ]
    const typed = new Map<string, string>()
    for (let step = 0; step < 30; step++) {
      const { from, people } = places[upTo(3)]!
      const action = random()
      const person = people[upTo(2)]!
      if (action < 0.6) {
        const at = upTo(person.text.length + 1)
        person.splice(at, random() < 0.5 ? Math.min(upTo(7), person.text.length - at) : 0, ['x', 'new ', ' ', '\n', 'two words'][upTo(5)]!)
        person.recorder.closeNote()
        const note = [...notesOf(person.doc).values()].filter(({ client }) => client === person.doc.clientID).at(-1)!
        typed.set(`${note.client}:${note.n}`, typedText(person.doc, note))
        if (random() < 0.7) swap(people[0]!, people[1]!)
      } else if (from && action < 0.75) people[0]!.receive(owner.send()) // an update from main
      else if (from) {
        swap(people[0]!, people[1]!)
        const { preview, policy, pick } = start(owner, people[0]!, from)
        for (let i = 0; i < 60; i++) {
          const [clash] = await policy.clashes()
          if (!clash) break
          await (clash.duplicates ? preview.recorder.removeDuplicates(async () => (await policy.clashes())[0], key) : pick(clash.versions[upTo(clash.versions.length)]!.text))
          count.picks++
        }
        expect(await policy.clashes(), `run ${run}`).toEqual([])
        const wanted = textOf(preview.doc).toString()
        preview.finish()
        count.merges++
        expect(owner.text, `run ${run}`).toBe(wanted)
        expect(await owner.clashes(), `run ${run}`).toEqual([])
      }
    }
    // Everything typed on something that was merged is still in the history, and every copy agrees.
    for (const person of places.flatMap(({ people }) => people)) {
      expect(unexplained(person.doc), `run ${run}`).toEqual([])
      for (const note of notesOf(person.doc).values()) {
        const wrote = typed.get(`${note.client}:${note.n}`)
        if (wrote !== undefined) expect(typedText(person.doc, note), `run ${run}`).toBe(wrote)
      }
    }
    const copy = new Person('Copy', key.docId, owner.send())
    expect([copy.text, await copy.clashes()], `run ${run}`).toEqual([owner.text, await owner.clashes()])
  }
  expect(count.merges).toBeGreaterThan(100)
  expect(count.picks).toBeGreaterThan(50)
}, 60_000)
