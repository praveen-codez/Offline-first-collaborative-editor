// Named cases from SPEC.md 6.2. The starting text is itself typed through the recorder, as in the real app.
import { expect, test } from 'vitest'
import { noteKey, notesOf, textOf } from '../../core/doc.ts'
import { createOwnerKey } from '../../core/owner.ts'
import { Person } from './person.ts'

const key = await createOwnerKey()
const otherKey = await createOwnerKey()

function world(text = 'There are 5 boats in the harbour', online = false) {
  const owner = new Person('Owner', key.docId, undefined, true)
  textOf(owner.doc).insert(0, text)
  const start = owner.send()
  owner.online = online
  const [asha, ravi, meera] = ['Asha', 'Ravi', 'Meera'].map((name) => new Person(name, key.docId, start, online))
  return { owner, asha: asha!, ravi: ravi!, meera: meera! }
}
function syncAll(...people: Person[]): void {
  for (let round = 0; round < 2; round++) {
    for (const from of people) for (const to of people) if (from !== to) to.receive(from.send())
  }
}
const see = async (person: Person): Promise<string> =>
  (await person.clashes()).map((c) => c.versions.map((v) => `${v.author}:${v.text}`).join(' | ')).join(' ; ') || 'none'

test('different words merge', async () => {
  const { owner, asha, ravi } = world()
  asha.replace('5', '6')
  ravi.replace('harbour', 'bay')
  syncAll(owner, asha, ravi)
  expect(await see(owner)).toBe('none')
  expect(owner.text).toBe('There are 6 boats in the bay')
})
test('same word clashes, and the owner pick settles it', async () => {
  const { owner, asha, ravi } = world()
  asha.replace('5', '6')
  ravi.replace('5', '7')
  syncAll(owner, asha, ravi)
  expect(await see(ravi)).toBe('Asha:6 | Ravi:7')
  await owner.pick('7', key)
  syncAll(owner, asha, ravi)
  expect(await see(asha)).toBe('none')
  expect(asha.text).toBe('There are 7 boats in the harbour')
})
test('a pick with another key stays open until the owner settles it', async () => {
  const { owner, asha, ravi } = world()
  asha.replace('5', '6')
  ravi.replace('5', '7')
  syncAll(owner, asha, ravi)
  await asha.pick('6', otherKey)
  syncAll(owner, asha, ravi)
  expect(await see(owner)).not.toBe('none')
  await owner.pick('7', key)
  syncAll(owner, asha, ravi)
  expect(await see(ravi)).toBe('none')
  expect(ravi.text).toBe('There are 7 boats in the harbour')
})
test('a changed pick is rejected', async () => {
  const { owner, asha, ravi } = world()
  asha.replace('5', '6')
  ravi.replace('5', '7')
  syncAll(owner, asha, ravi)
  await owner.pick('7', key)
  expect(await see(owner)).toBe('none')
  const pick = [...notesOf(owner.doc).values()].find((note) => note.sig)!
  notesOf(owner.doc).set(noteKey(pick), { ...pick, author: 'Asha' })
  expect(await see(owner)).not.toBe('none')
})
test('delete against change, and the owner picks the deletion', async () => {
  const { owner, asha, ravi } = world()
  asha.replace('5', '')
  ravi.replace('5', '7')
  syncAll(owner, asha, ravi)
  expect(await see(owner)).toBe('Asha: | Ravi:7')
  await owner.pick('', key)
  syncAll(owner, asha, ravi)
  expect(await see(asha)).toBe('none')
  expect(asha.text).toBe('There are  boats in the harbour')
})
test('edited twice shows the newest version', async () => {
  const { owner, asha, ravi } = world()
  asha.replace('5 boats', '6 ships').recorder.closeNote()
  asha.replace('6', '8')
  ravi.replace('5', '7')
  syncAll(owner, asha, ravi)
  expect(await see(owner)).toBe('Asha:8 ships | Ravi:7 boats')
})
test('three words, three people', async () => {
  const { owner, asha, ravi, meera } = world()
  asha.replace('5', '6')
  syncAll(owner, asha, ravi)
  ravi.replace('harbour', 'bay')
  meera.replace('boats', 'ships')
  syncAll(owner, asha, ravi, meera)
  expect(await see(owner)).toBe('none')
  expect(owner.text).toBe('There are 6 ships in the bay')
})
test('a newer edit by someone who saw the older one does not clash', async () => {
  const { owner, asha, ravi } = world()
  asha.replace('5', '6')
  syncAll(owner, asha, ravi)
  ravi.replace('6', '7')
  syncAll(owner, asha, ravi)
  expect(await see(owner)).toBe('none')
  expect(owner.text).toBe('There are 7 boats in the harbour')
})
test('a late version goes back to the owner', async () => {
  const { owner, asha, ravi, meera } = world()
  asha.replace('5', '6')
  ravi.replace('5', '7')
  meera.replace('5', '9')
  syncAll(owner, asha, ravi)
  await owner.pick('7', key)
  syncAll(owner, asha, ravi, meera)
  expect(await see(owner)).toBe('Meera:9 | Owner:7')
})
test('everyone online: no clash', async () => {
  const { owner, asha, ravi } = world(undefined, true)
  asha.replace('5', '6')
  ravi.replace('5', '7')
  syncAll(owner, asha, ravi)
  expect(await see(owner)).toBe('none')
})
test('the same delete twice, then a word typed in its place', async () => {
  const { owner, asha, ravi } = world()
  asha.replace(' 5', '')
  ravi.replace(' 5', '')
  syncAll(owner, asha, ravi)
  asha.splice('There are'.length, 0, ' 8')
  syncAll(owner, asha, ravi)
  expect(await see(owner)).toBe('none')
  expect(owner.text).toBe('There are 8 boats in the harbour')
})
test('a line deleted, another line edited', async () => {
  const { owner, asha, ravi } = world('one\ntwo\nthree')
  asha.replace('two\n', '')
  ravi.splice(ravi.text.length, 0, ' four')
  syncAll(owner, asha, ravi)
  expect(await see(owner)).toBe('none')
  expect(owner.text).toBe('one\nthree four')
})
test('touching edits count as a clash', async () => {
  const { owner, asha, ravi } = world('one two')
  asha.replace(' ', '\n')
  ravi.replace('two', '2')
  syncAll(owner, asha, ravi)
  expect(await owner.clashes()).toHaveLength(1)
})
test('Hindi words', async () => {
  const { owner, asha, ravi } = world('नमस्ते दुनिया')
  asha.replace('दुनिया', 'भारत')
  ravi.replace('दुनिया', 'दोस्त')
  syncAll(owner, asha, ravi)
  expect(await see(owner)).toBe('Asha:भारत | Ravi:दोस्त')
})
test('a retyped phrase against one word in it', async () => {
  const { owner, asha, ravi } = world()
  asha.replace('There are 5 boats', 'We saw 5 boats')
  ravi.replace('5', '7')
  syncAll(owner, asha, ravi)
  expect(await see(owner)).toBe('Asha:We saw 5 boats | Ravi:There are 7 boats')
})
test('a newer edit by another person inside a phrase', async () => {
  const { owner, asha, ravi, meera } = world()
  asha.replace('5 boats', '6 ships')
  syncAll(owner, asha, meera)
  meera.replace('6', '8')
  ravi.replace('5', '7')
  syncAll(owner, asha, ravi, meera)
  expect(await see(owner)).toBe('Meera:8 ships | Ravi:7 boats')
})
// The prototype showed only part of these lines, or no clash at all, and the rest was deleted without a word.
test('a line deleted while another person types beside words that were added to it earlier', async () => {
  const { owner, asha, ravi } = world('Trip\nMeet at noon\nFood', true)
  ravi.replace('noon', 'noon sharp')
  syncAll(owner, asha, ravi)
  asha.online = ravi.online = false
  asha.replace('Meet at noon sharp\n', '')
  ravi.splice(ravi.text.indexOf(' sharp'), 0, ' on Friday')
  syncAll(owner, asha, ravi)
  expect(await see(owner)).toBe('Asha: | Ravi:Meet at noon on Friday sharp\n')
  await owner.pick('Meet at noon on Friday sharp\n', key)
  syncAll(owner, asha, ravi)
  expect(await see(asha)).toBe('none')
  expect(asha.text).toBe('Trip\nMeet at noon on Friday sharp\nFood')
})
test('a line deleted while another person types where a letter had been deleted earlier', async () => {
  const { owner, asha, ravi } = world('Trip\nMeet at noon!\nFood', true)
  ravi.replace('!', '')
  syncAll(owner, asha, ravi)
  asha.online = ravi.online = false
  asha.replace('Meet at noon\n', '')
  ravi.splice(ravi.text.indexOf('\nFood'), 0, ' on Friday')
  syncAll(owner, asha, ravi)
  expect(await see(owner)).toBe('Asha: | Ravi:Meet at noon on Friday\n')
})
test('a line deleted after one of its words had been replaced', async () => {
  const { owner, asha, ravi } = world('Trip\nBring four red boats\nFood', true)
  asha.replace('four', 'five')
  syncAll(owner, asha, ravi)
  asha.online = ravi.online = false
  asha.replace('Bring five red boats\n', '')
  ravi.replace('boats', 'boats and tents')
  syncAll(owner, asha, ravi)
  expect(await see(owner)).toBe('Asha: | Ravi:Bring five red boats and tents\n')
})
test('two words changed one at a time, with a word typed between them by another person', async () => {
  const { owner, asha, ravi } = world('one two three four')
  asha.replace('one', '1').replace('four', '4')
  ravi.replace('two three', 'two or three')
  syncAll(owner, asha, ravi)
  expect(await see(owner)).toBe('none')
})
