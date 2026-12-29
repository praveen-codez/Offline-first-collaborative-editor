// Random edits anywhere in real sentences. Every device must agree, the owner must be able to clear every clash,
// and no text inside a clash may be missing from all of its versions.
// Usage: node tests/clashes/fuzz.ts [runs] [seed] [branches]. With "branches", whoever would be offline is online on one
// of three branches instead, and everyone else is on main.
import { textOf } from '../../core/doc.ts'
import { createOwnerKey } from '../../core/owner.ts'
import { Person, randomFrom, swap } from './person.ts'

const RUNS = Number(process.argv[2] ?? 100)
const SEED = Number(process.argv[3] ?? 1)
const BRANCHES = process.argv[4] === 'branches'
const TYPED = ['x', 'new ', ' ', '\n', 'two words', 'é']
const key = await createOwnerKey()
const count = { clashes: 0, differ: 0, badRange: 0, stuck: 0, unowned: 0 }
let slowest = 0

async function clashesOf(person: Person) {
  const start = performance.now()
  const clashes = await person.clashes()
  slowest = Math.max(slowest, performance.now() - start)
  return clashes
}

for (let run = 0; run < RUNS; run++) {
  const random = randomFrom(run + SEED * 10_000)
  const upTo = (n: number) => Math.floor(random() * n)
  const owner = new Person('A', key.docId)
  textOf(owner.doc).insert(0, 'There are 5 boats in the harbour.\nTwo of them leave today.\n\nThe rest stay.')
  const people = [owner, ...[...'BCDEFGHIJ'].map((name, i) => new Person(name, key.docId, owner.send(), BRANCHES, BRANCHES && (run % 2 === 0 || i % 2 === 0) ? `b${i % 3}` : ''))]
  // In every second run, half of the people are online.
  if (BRANCHES) owner.online = true
  else if (run % 2) people.forEach((person, i) => (person.online = i % 2 === 0))

  for (let step = 0; step < 60; step++) {
    const person = people[upTo(10)]!
    if (random() < 0.7) {
      const at = upTo(person.text.length + 1)
      const length = random() < 0.6 ? Math.min(upTo(9), person.text.length - at) : 0
      const typed = random() < 0.7 ? TYPED[upTo(6)]! : ''
      person.splice(at, length, typed)
      if (random() < 0.3) person.recorder.closeNote()
    } else {
      const other = people[upTo(10)]!
      if (person !== other) swap(person, other)
    }
  }
  for (let i = 0; i < 2; i++) for (const person of people.slice(1)) swap(owner, person)

  const views = new Set<string>()
  for (const person of people) views.add(person.text + JSON.stringify(await clashesOf(person)))
  if (views.size > 1) count.differ++
  for (const { visible, merged, versions } of await clashesOf(owner)) {
    count.clashes++
    // Text in no version would vanish with a pick.
    if ([...merged].some((ch) => !versions.some((v) => v.text.includes(ch)))) count.unowned++
    if (owner.text.slice(visible.from, visible.from + visible.len) !== merged) count.badRange++
  }
  for (let i = 0; i < 80; i++) {
    const first = (await clashesOf(owner))[0]
    if (!first) break
    await owner.pick(first.versions[0]!.text, key)
  }
  if ((await clashesOf(owner)).length) count.stuck++
}
console.log(RUNS, 'runs', { ...count, slowestMs: Math.round(slowest) })
process.exit(count.differ || count.stuck || count.badRange || count.unowned ? 1 : 0)
