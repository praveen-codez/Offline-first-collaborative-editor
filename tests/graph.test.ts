// The branch graph's layout, also for random histories: no line may run through a commit it does not belong to.
import { expect, test } from 'vitest'
import * as Y from 'yjs'
import type { Commit } from '../core/commits.ts'
import { graphOf } from '../core/graph.ts'
import { randomFrom } from './clashes/person.ts'

/** "c b a,b": commit c on branch b ("-" for main) with parents a and b. */
const commits = (...rows: string[]): Commit[] =>
  rows.map((row) => {
    const [id, branch, parents = ''] = row.split(' ')
    return { id: id!, message: id!, author: 'Asha', ...(branch !== '-' && { branch }), kind: 'commit', parents: parents.split(',').filter(Boolean), moment: Y.emptySnapshot }
  })
const lanes = (list: Commit[]) => graphOf(list).dots.map(({ id, lane }) => `${id}${lane}`).join(' ')
const lines = (list: Commit[]) => graphOf(list).lines.map(({ parent, child, lane, branch }) => `${list[parent]!.id}-${list[child]!.id} ${branch || 'main'} ${lane}`)

test('no commits, and one branch', () => {
  expect(graphOf([])).toEqual({ dots: [], lines: [], lanes: 0 })
  expect(lanes(commits('a -', 'b - a', 'c - b'))).toBe('a0 b0 c0')
})

test('a branch leaves main and comes back in its own lane', () => {
  const list = commits('a -', 'b - a', 'x plan a', 'y plan x', 'm - b,y')
  expect(lanes(list)).toBe('a0 b0 x1 y1 m0')
  expect(lines(list)).toEqual(['a-b main 0', 'a-x plan 1', 'x-y plan 1', 'b-m main 0', 'y-m plan 1'])
})

test('a lane is used again after a merge, but not by two branches at once', () => {
  expect(lanes(commits('a -', 'x one a', 'm - a,x', 'y two m', 'n - m,y'))).toBe('a0 x1 m0 y1 n0')
  expect(lanes(commits('a -', 'x one a', 'y two a', 'm - a,x', 'n - m,y'))).toBe('a0 x1 y2 m0 n0')
})

test('commits made without seeing each other stand side by side', () => {
  const list = commits('a -', 'b - a', 'c - a', 'd - b,c')
  expect(lanes(list)).toBe('a0 b0 c1 d0')
  expect(lines(list)).toContain('a-c main 1')
})

test('a branch that goes on after its merge', () => {
  const list = commits('a -', 'x plan a', 'y plan x', 'm - a,x', 'z plan y', 'n - m,z')
  expect(lanes(list)).toBe('a0 x1 y1 m0 z1 n0')
  expect(lines(list)).toContain('x-m plan 2') // not through y
})

test('parents that are missing or come later are left out', () => {
  expect(graphOf(commits('a - b,gone', 'b - a')).lines).toHaveLength(1)
})

test('random histories: every line is free of other commits, and lanes hold one line at a time', () => {
  const random = randomFrom(7)
  const upTo = (n: number) => Math.floor(random() * n)
  for (let run = 0; run < 400; run++) {
    const rows: string[] = []
    for (let i = 0; i < 2 + upTo(25); i++) {
      const parents = new Set(Array.from({ length: i ? 1 + upTo(3) : 0 }, () => `c${Math.max(0, i - 1 - upTo(6))}`))
      rows.push(`c${i} ${['-', 'one', 'two', 'three'][upTo(4)]} ${[...parents].join(',')}`)
    }
    const list = commits(...rows)
    const { dots, lines, lanes: count } = graphOf(list)
    const story = rows.join('\n')
    expect(lines.length, story).toBe(list.reduce((sum, { parents }) => sum + parents.length, 0))
    const upright = new Map<string, string>()
    for (const { parent, child, lane, branch } of lines) {
      expect(lane < count, story).toBe(true)
      for (let row = parent + 1; row < child; row++) {
        expect(dots[row]!.lane === lane, `${story}\nline ${parent}-${child} runs through ${row}`).toBe(false)
        // Lines from one commit may share a lane. Others may not, as nobody could tell which is which.
        const before = upright.get(`${row} ${lane}`)
        expect(before === undefined || before === `${parent} ${branch}`, `${story}\nlane ${lane} holds two lines at ${row}`).toBe(true)
        upright.set(`${row} ${lane}`, `${parent} ${branch}`)
      }
    }
  }
})
