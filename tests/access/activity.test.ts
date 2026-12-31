// The activity log of one document, on a real SQLite database but without a server.
import { expect, test } from 'vitest'
import { Activity, MOST_ENTRIES } from '../../server/access/activity.ts'
import { memorySql } from '../auth/sql.ts'

test('the log lists the newest first, in the order things happened, whatever the clock said', () => {
  const log = new Activity(memorySql())
  log.add('Praveen', { did: 'claim' }, 5000)
  log.add('Praveen', { did: 'role', who: 'Ravi', role: 'editor' }, 1000) // a clock that went back
  log.add('Ravi', { did: 'joined', who: 'Ravi' }, 3000)
  expect(log.list().map(({ by, deed }) => [by, deed.did])).toEqual([['Ravi', 'joined'], ['Praveen', 'role'], ['Praveen', 'claim']])
  expect(log.list()[1]).toMatchObject({ at: 1000, deed: { who: 'Ravi', role: 'editor' } })
})

test('the log keeps only the newest entries', () => {
  const log = new Activity(memorySql())
  for (let turn = 0; turn < MOST_ENTRIES + 20; turn++) log.add('Praveen', { did: 'guests', on: turn % 2 === 0 }, turn)
  const kept = log.list()
  expect(kept).toHaveLength(MOST_ENTRIES)
  expect([kept[0]!.at, kept.at(-1)!.at]).toEqual([MOST_ENTRIES + 19, 20])
})

test('the log is read again after the room slept', () => {
  const sql = memorySql()
  new Activity(sql).add('Praveen', { did: 'delete' }, 1)
  new Activity(sql).add('Praveen', { did: 'restore' }, 2)
  expect(new Activity(sql).list().map(({ deed }) => deed.did)).toEqual(['restore', 'delete'])
})
