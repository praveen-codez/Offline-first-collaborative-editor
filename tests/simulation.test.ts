import { describe, expect, test } from 'vitest'
import * as Y from 'yjs'
import { createDoc, notesOf, textOf } from '../core/doc.ts'
import { Simulation } from '../web/simulation.ts'
import { randomFrom } from './clashes/person.ts'
import { unexplained } from './unexplained.ts'

/** The story of the demo page: some people go offline, everyone edits, then they reconnect. */
async function story(seed: number, steps = 60) {
  const sim = await Simulation.create(randomFrom(seed))
  for (const person of sim.some(5)) sim.setOnline(person, false)
  for (let i = 0; i < steps; i++) await sim.step()
  for (const person of sim.people) sim.setOnline(person, true)
  return sim
}

test('nothing is lost, before and after the owner settles everything', async () => {
  let clashes = 0
  for (let seed = 0; seed < 25; seed++) {
    const sim = await story(seed)
    const before = sim.check()
    expect(before, `seed ${seed}`).toMatchObject({ copies: 11, sameText: true, problems: [] })
    expect(before.edits).toBeGreaterThan(40)
    const lists = await Promise.all(sim.people.map((person) => person.policy.clashes()))
    for (const list of lists) expect(list).toEqual(lists[0])
    clashes += lists[0]!.length

    for (let i = 0; i < 60 && (await sim.settleOne()); i++);
    expect(await sim.people[0]!.policy.clashes(), `seed ${seed}`).toEqual([])
    expect(sim.check(), `seed ${seed}`).toMatchObject({ sameText: true, problems: [] })
    expect(unexplained(sim.server)).toEqual([])
  }
  expect(clashes).toBeGreaterThan(25) // a demo without clashes shows nothing
})

test('typing several things in one note is checked too', async () => {
  const sim = await story(1, 10)
  const { doc } = sim.people[3]!
  textOf(doc).insert(5, 'abc')
  textOf(doc).insert(0, 'xyz')
  textOf(doc).delete(1, 1)
  expect(sim.check()).toMatchObject({ sameText: true, problems: [] })
})

describe('the check fails when something really is lost', () => {
  test('a different visible text', async () => {
    const sim = await story(2)
    sim.check()
    sim.server.transact(() => textOf(sim.server).delete(0, 1), 'remote')
    expect(sim.ledger.check(new Map([['Asha', sim.people[0]!.doc], ['Server', sim.server]])).sameText).toBe(false)
  })
  test('a missing note', async () => {
    const sim = await story(3)
    sim.check()
    notesOf(sim.server).delete([...notesOf(sim.server).keys()][5]!)
    expect(sim.ledger.check(new Map([['Server', sim.server]])).problems).toContain('Server is missing an edit')
  })
  test('deleted text thrown away, as Yjs does unless told not to', async () => {
    const sim = await story(4)
    sim.check()
    const careless = new Y.Doc({ gc: true })
    Y.applyUpdate(careless, Y.encodeStateAsUpdate(sim.server))
    expect(textOf(careless).toString()).toBe(textOf(sim.server).toString()) // it looks fine
    const { problems, sameText } = sim.ledger.check(new Map([['Careless', careless]]))
    expect(sameText).toBe(true)
    expect(problems.some((problem) => problem.startsWith('Careless lost text typed by'))).toBe(true)
  })
  test('a copy that never received the last edits', async () => {
    const sim = await story(5)
    const old = createDoc()
    Y.applyUpdate(old, Y.encodeStateAsUpdate(sim.people[0]!.doc))
    for (let i = 0; i < 5; i++) await sim.step()
    sim.check()
    expect(sim.ledger.check(new Map([['Old', old]])).problems.length).toBeGreaterThan(0)
  })
})
