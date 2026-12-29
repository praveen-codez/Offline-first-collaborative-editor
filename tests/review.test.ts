// Review: what others changed since the owner last kept it, and taking it back.
import { expect, test } from 'vitest'
import { notesOf, textOf } from '../core/doc.ts'
import { newsFor } from '../core/news.ts'
import { createOwnerKey } from '../core/owner.ts'
import { OwnerPolicy } from '../core/policy.ts'
import { Reviewed, undoChanges, type ReviewItem } from '../core/review.ts'
import { Person, randomFrom, swap } from './clashes/person.ts'

const key = await createOwnerKey()

function world(text: string, online = true) {
  const owner = new Person('Owner', key.docId, undefined, true)
  textOf(owner.doc).insert(0, text)
  const start = owner.send()
  owner.online = online
  const [asha, ravi] = ['Asha', 'Ravi'].map((name) => new Person(name, key.docId, start, online)) as [Person, Person]
  return { owner, asha, ravi, seen: Reviewed.upToNow(owner.doc) }
}
const syncAll = (...people: Person[]) => {
  for (let round = 0; round < 2; round++) for (const from of people) for (const to of people) if (from !== to) to.receive(from.send())
}
async function itemsOf(seen: Reviewed, owner: Person): Promise<ReviewItem[]> {
  const clashes = await owner.clashes()
  return seen.changes(owner.doc, await new OwnerPolicy(owner.doc, key.docId).validPicks(), clashes)
}
const show = ({ author, parts }: ReviewItem) => `${author}: ${parts.map(({ kind, text }) => (kind === 'added' ? '+' : '-') + text).join(' ')}`
const see = async (seen: Reviewed, owner: Person) => (await itemsOf(seen, owner)).map(show)
const undo = (owner: Person, items: ReviewItem[]) => owner.recorder.undoing(items[0]!.author, () => owner.doc.transact(() => undoChanges(textOf(owner.doc), items)))

const PLAN = 'Plan\nBring four red boats\nMeet at noon'

test('a removed line is there to see, though nobody else touched it', async () => {
  const { owner, asha, seen } = world(PLAN)
  asha.replace('Bring four red boats\n', '')
  swap(owner, asha)
  expect(await see(seen, owner)).toEqual(['Asha: -Bring four red boats\n'])
})
test('both online: the line that one removed, and the word another added to it', async () => {
  const { owner, asha, ravi, seen } = world(PLAN)
  asha.replace('Bring four red boats\n', '')
  ravi.splice(ravi.text.indexOf('red'), 0, 'big ')
  syncAll(owner, asha, ravi)
  expect(await owner.clashes()).toEqual([])
  const items = await itemsOf(seen, owner)
  expect(items.map(show)).toEqual(['Asha: -Bring four  -red boats\n', 'Ravi: +big '])
  // Taking back only the removal brings the line back with the word in its place.
  undo(owner, items.filter(({ author }) => author === 'Asha'))
  expect(owner.text).toBe('Plan\nBring four big red boats\nMeet at noon')
})
test('a word replaced by another is one change', async () => {
  const { owner, ravi, seen } = world(PLAN)
  ravi.replace('red', 'blue')
  ravi.replace('noon', 'one')
  swap(owner, ravi)
  const items = await itemsOf(seen, owner)
  expect(items).toHaveLength(2)
  expect(items[0]!.parts.filter(({ kind }) => kind === 'removed').map(({ text }) => text).join('')).toBe('red')
  expect(items[0]!.parts.filter(({ kind }) => kind === 'added').map(({ text }) => text).join('')).toBe('blue')
  undo(owner, [items[0]!])
  expect(owner.text).toBe(PLAN.replace('noon', 'one'))
})
test('own edits are not listed, but words of theirs that somebody removed are', async () => {
  const { owner, ravi, seen } = world(PLAN)
  owner.splice(owner.text.length, 0, ' sharp')
  swap(owner, ravi)
  expect(await see(seen, owner)).toEqual([])
  ravi.replace(' sharp', '')
  swap(owner, ravi)
  expect(await see(seen, owner)).toEqual(['Ravi: - sharp'])
})
test('somebody who takes the name of the owner is listed all the same', async () => {
  const { owner, seen } = world(PLAN)
  const other = new Person('Owner', key.docId, owner.send(), true)
  other.replace('noon', 'midnight')
  swap(owner, other)
  expect(await see(seen, owner)).toHaveLength(1)
})
test('what was kept stays away, also after closing the page', async () => {
  const { owner, asha, ravi, seen } = world(PLAN)
  asha.replace('four', 'five')
  ravi.replace('Meet at noon', 'Meet')
  syncAll(owner, asha, ravi)
  const [first, ...rest] = await itemsOf(seen, owner)
  seen.keep([first!])
  const again = Reviewed.read(String(seen), owner.doc)!
  expect((await itemsOf(again, owner)).map(({ id }) => id)).toEqual(rest.map(({ id }) => id))
  again.keep(rest)
  expect(await see(again, owner)).toEqual([])
  expect(again.tidy(owner.doc)).toBe(true)
  expect(await see(again, owner)).toEqual([])
  asha.replace('five', 'six')
  swap(owner, asha)
  expect(await see(again, owner)).toHaveLength(1)
  expect(Reviewed.read(null, owner.doc)).toBeNull()
  expect(Reviewed.read('{"moment":"?"}', owner.doc)).toBeNull()
})
test('a clash is left to its cards, and a pick decides it', async () => {
  const { owner, asha, ravi, seen } = world('There are 5 boats and 3 flags', false)
  asha.replace('5', '6')
  ravi.replace('5', '7').replace('flags', 'drums')
  syncAll(owner, asha, ravi)
  expect((await owner.clashes())[0]!.before).toBe('5')
  expect((await itemsOf(seen, owner)).map(({ author }) => author)).toEqual(['Ravi'])
  await owner.pick('7', key)
  expect(await see(seen, owner)).toHaveLength(1)
  await undo(owner, await itemsOf(seen, owner))
  expect(owner.text).toBe('There are 7 boats and 3 flags')
})
test('a co-owner is not shown what the owner has already undone', async () => {
  const { owner, asha, ravi, seen } = world(PLAN)
  const other = Reviewed.upToNow(ravi.doc)
  asha.replace('red', 'blue')
  swap(owner, asha)
  undo(owner, await itemsOf(seen, owner))
  swap(owner, ravi)
  expect(ravi.text).toBe(PLAN)
  expect(await see(other, ravi)).toEqual([])
})
test('words removed right beside a clash are not lost between its cards and the list', async () => {
  const { owner, asha, ravi } = world(PLAN)
  asha.replace('four', 'five')
  syncAll(owner, asha, ravi)
  const seen = Reviewed.upToNow(owner.doc)
  asha.online = ravi.online = false
  asha.replace('Bring five red boats\n', '')
  ravi.splice(ravi.text.indexOf(' boats'), 0, ' new')
  syncAll(owner, asha, ravi)
  const [clash] = await owner.clashes()
  const removed = (await itemsOf(seen, owner)).flatMap(({ parts }) => parts.map(({ text }) => text)).join('')
  expect(removed + clash!.before).toBe('Bring five red boats\n')
})
test('two people with the same change: the extra copy goes by itself, so it still has to be looked at', async () => {
  const { owner, asha, ravi, seen } = world('There are 5 boats', false)
  asha.replace('5', '6')
  ravi.replace('5', '6')
  syncAll(owner, asha, ravi)
  await owner.tidy(key)
  expect(owner.text).toBe('There are 6 boats')
  const items = await itemsOf(seen, owner)
  expect(items.flatMap(({ parts }) => parts.map(({ kind, text }) => `${kind} ${text}`)).sort()).toEqual(['added 6', 'removed 5'])
  undo(owner, items)
  expect(owner.text).toBe('There are 5 boats')
})
test('a removed line comes back with its look', async () => {
  const { owner, asha } = world('one\ntwo\nthree')
  textOf(owner.doc).format(0, 3, { bold: true })
  textOf(owner.doc).format(3, 1, { block: 'h1' })
  swap(owner, asha)
  const seen = Reviewed.upToNow(owner.doc)
  const before = JSON.stringify(textOf(owner.doc).toDelta())
  asha.replace('one\n', '')
  swap(owner, asha)
  undo(owner, await itemsOf(seen, owner))
  swap(owner, asha)
  for (const { doc } of [owner, asha]) expect(JSON.stringify(textOf(doc).toDelta())).toBe(before)
  expect(await see(seen, owner)).toHaveLength(1) // until the page also keeps it, as nobody deleted it but Asha
})
test('the text from before is shown beside a clash, and not once it is unclear', async () => {
  const { owner, asha, ravi } = world(PLAN, false)
  asha.replace('Bring four red boats\n', '')
  ravi.replace('boats', 'boats and two tents')
  syncAll(owner, asha, ravi)
  const [clash] = await owner.clashes()
  expect(clash!.versions.map(({ author, text }) => `${author}: ${text}`)).toEqual(['Asha: ', 'Ravi: Bring four red boats and two tents\n'])
  expect(clash!.before).toBe('Bring four red boats\n')
})
test('people hear what became of their words', async () => {
  const { owner, asha, ravi, seen } = world('There are 5 boats', false)
  asha.replace('5', '6')
  ravi.replace('5', '7')
  syncAll(owner, asha, ravi)
  await owner.pick('7', key)
  asha.replace('boats', 'ships')
  syncAll(owner, asha, ravi)
  undo(owner, await itemsOf(seen, owner))
  syncAll(owner, asha, ravi)
  const settles = await new OwnerPolicy(asha.doc, key.docId).validPicks()
  const news = (name: string) => [...notesOf(asha.doc).values()].map((note) => newsFor(name, asha.doc, note, settles(note))).filter((one) => one !== null)
  expect(news('Asha')).toEqual([{ by: 'Owner', kind: 'chose', gone: '6', now: '7' }, { by: 'Owner', kind: 'undid', gone: expect.stringContaining('s'), now: expect.any(String) }])
  expect(news('Ravi')).toEqual([{ by: 'Owner', kind: 'chose', gone: '7', now: '7' }])
  expect(news('Owner')).toEqual([])
})
test('at random: undoing everything brings the old text back, and keeping everything leaves nothing', async () => {
  for (let run = 0; run < 150; run++) {
    const random = randomFrom(run)
    const upTo = (n: number) => Math.floor(random() * n)
    const { owner, asha, ravi, seen } = world('one two three\nfour five six\nseven 8 nine')
    const before = owner.text
    for (let step = 0; step < 8; step++) {
      const person = random() < 0.5 ? asha : ravi
      const at = upTo(person.text.length + 1)
      person.splice(at, Math.min(upTo(6), person.text.length - at), ['', 'x', ' new', '\n', 'é🚣'][upTo(5)]!)
      if (random() < 0.6) syncAll(owner, asha, ravi)
    }
    syncAll(owner, asha, ravi)
    const items = await itemsOf(seen, owner)
    if (run % 2) {
      seen.keep(items)
      expect(await see(seen, owner), `run ${run}`).toEqual([])
      continue
    }
    owner.doc.transact(() => undoChanges(textOf(owner.doc), items))
    expect(owner.text, `run ${run}`).toBe(before)
  }
})
