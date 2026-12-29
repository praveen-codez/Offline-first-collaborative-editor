// 10 people, many rounds of editing, owner picks, fake picks and syncing, checked against a separate model.
// Usage: node tests/clashes/rounds.ts [runs] [seed] [branches]. With "branches", everyone is online but on a branch of
// their own, which must give the same clashes as everyone being offline.
import type { Clash } from '../../core/clashes.ts'
import { textOf } from '../../core/doc.ts'
import { createOwnerKey } from '../../core/owner.ts'
import { Person, randomFrom, swap } from './person.ts'

const RUNS = Number(process.argv[2] ?? 40)
const SEED = Number(process.argv[3] ?? 5)
const BRANCHES = process.argv[4] === 'branches'
const ROUNDS = 40
const WORDS = 8
const key = await createOwnerKey()
const otherKey = await createOwnerKey()
const count = { edits: 0, ownerPicks: 0, blocked: 0, checks: 0, clashViews: 0, wrong: 0, copiesDiffer: 0 }

/** The model: a version of one word, and the versions its author replaced. */
interface Known { id: number; word: number; text: string; who: string; replaced: number[] }
interface Player { person: Person; known: Map<number, Known> }

const label = (parts: string[]) => parts.sort().join('|')
const clashLabel = (clash: Clash) => label(clash.versions.map((v) => v.author + v.text))
const headLabel = (heads: { who: string; text: string }[]) => label(heads.map((h) => h.who + h.text))
const versionsOf = (player: Player, word: number) => [...player.known.values()].filter((v) => v.word === word)

/** The versions of a word that nobody has replaced, as far as this player knows. */
function headsOf(player: Player, word: number): { who: string; text: string }[] {
  const versions = versionsOf(player, word)
  const replaced = new Set(versions.flatMap((v) => v.replaced))
  const heads = versions.filter((v) => !replaced.has(v.id))
  return heads.length ? heads : [{ text: `s${word}`, who: '' }]
}

async function verify(player: Player, run: number): Promise<void> {
  count.checks++
  const found = (await player.person.clashes()).map(clashLabel).sort()
  const words = player.person.text.split(' ')
  const expected: string[] = []
  let textIsRight = true
  for (let word = 0; word < WORDS; word++) {
    const heads = headsOf(player, word)
    if (heads.length > 1) {
      expected.push(headLabel(heads))
      count.clashViews++
    } else if (words[word] !== heads[0]!.text) textIsRight = false
  }
  if (textIsRight && JSON.stringify(found) === JSON.stringify(expected.sort())) return
  if (count.wrong++ < 2) console.log({ run, person: player.person.name, found, expected, text: player.person.text })
}

function sync(one: Player, other: Player): void {
  swap(one.person, other.person)
  one.known = new Map([...one.known, ...other.known])
  other.known = new Map(one.known)
}

for (let run = 0; run < RUNS; run++) {
  const random = randomFrom(run + SEED * 1000)
  const writer = new Person('Z', key.docId)
  writer.doc.clientID = 1
  textOf(writer.doc).insert(0, Array.from({ length: WORDS }, (_, i) => `s${i}`).join(' '))
  const start = writer.send()
  const players: Player[] = [...'ABCDEFGHIJ'].map((name) => ({ person: new Person(name, key.docId, start, BRANCHES, BRANCHES ? name : ''), known: new Map() }))
  const boss = players[0]!
  const anyone = () => players[Math.floor(random() * 10)]!
  let lastId = 0

  for (let round = 0; round < ROUNDS; round++) {
    const player = anyone()
    const word = Math.floor(random() * WORDS)
    const heads = headsOf(player, word)
    if (random() < 0.6) {
      const id = ++lastId
      const text = `v${id}v`
      const versions = versionsOf(player, word)
      let replaced = versions.map((v) => v.id)
      if (heads.length === 1) {
        player.person.replace(heads[0]!.text, text).recorder.closeNote()
        count.edits++
      } else {
        const wanted = headLabel(heads)
        const find = async () => (await player.person.clashes()).find((c) => clashLabel(c) === wanted)
        if (!(await player.person.recorder.pick(find, text, player === boss ? key : otherKey))) {
          count.wrong++
          continue
        }
        if (player === boss) count.ownerPicks++
        else {
          replaced = versions.filter((v) => v.who === player.person.name).map((v) => v.id)
          count.blocked++
        }
      }
      player.known.set(id, { id, word, text, who: player.person.name, replaced })
    } else {
      const other = anyone()
      if (other === player) continue
      sync(player, other)
      await verify(player, run)
      await verify(other, run)
    }
  }

  const others = players.slice(1)
  for (let i = 0; i < 2; i++) for (const player of others) sync(boss, player)
  for (const player of players) await verify(player, run)
  for (let i = 0; i < 50 && (await boss.person.clashes()).length; i++) await boss.person.pick(`x${i}x`, key)
  for (const player of others) player.person.receive(boss.person.send())
  for (const { person } of players) {
    if (!(await person.clashes()).length && person.text === boss.person.text) continue
    count.copiesDiffer++
    break
  }
}
console.log(RUNS, 'runs', count)
process.exit(count.wrong || count.copiesDiffer ? 1 : 0)
