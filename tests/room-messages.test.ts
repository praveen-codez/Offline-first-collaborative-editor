// What a page may ask a document's room. Whatever does not have exactly the right form is ignored.
import { expect, test } from 'vitest'
import { packJson, readAsk, type Ask } from '../core/room-messages.ts'

const read = (value: unknown) => readAsk(new TextEncoder().encode(JSON.stringify(value)))

/** One of each. The type makes sure that none is missing. */
const EACH: { [K in Ask['ask']]: Extract<Ask, { ask: K }> } = {
  claim: { ask: 'claim', pub: 'p', sig: 's', roomSig: 'r' },
  key: { ask: 'key', pub: 'p' },
  role: { ask: 'role', id: 'x', role: null },
  delete: { ask: 'delete', title: 'Boats' },
  restore: { ask: 'restore' },
  transfer: { ask: 'transfer', id: 'x' },
  invite: { ask: 'invite', email: 'ravi@example.com', role: 'viewer' },
  access: { ask: 'access', access: 'ask' },
  guests: { ask: 'guests', on: false },
  activity: { ask: 'activity' },
  publish: { ask: 'publish', version: 'a'.repeat(64) },
  unpublish: { ask: 'unpublish' },
  'link-make': { ask: 'link-make', label: 'Judges', access: 'view', guests: true, days: 7 },
  'link-off': { ask: 'link-off', code: 'abcdefghijklmnopqrstuv', remove: false },
  look: { ask: 'look', id: 'x' },
  accept: { ask: 'accept', id: 'x', size: 12 },
  reject: { ask: 'reject', id: 'x', size: 12 },
  seen: { ask: 'seen' },
  branch: { ask: 'branch', name: 'Plan B' },
  update: { ask: 'update' },
  fetch: { ask: 'fetch', id: 'x' },
  close: { ask: 'close', id: 'x', closed: true },
  rename: { ask: 'rename', id: 'x', name: 'Plan C' },
  protect: { ask: 'protect', on: true },
  'owners-branch': { ask: 'owners-branch', on: false },
  request: { ask: 'request', message: '' },
  withdraw: { ask: 'withdraw', n: 1 },
  decline: { ask: 'decline', n: 1, reason: 'not yet' },
  merged: { ask: 'merged', id: 'x', close: true },
}

test('every request arrives as it was sent', () => {
  for (const ask of Object.values(EACH)) expect(readAsk(packJson(ask))).toEqual(ask)
})

test('a request with a part missing, or of the wrong kind, is ignored', () => {
  for (const ask of Object.values(EACH)) {
    for (const part of Object.keys(ask).filter((name) => name !== 'ask')) {
      expect([ask.ask, part, read({ ...ask, [part]: undefined })]).toEqual([ask.ask, part, null])
      expect([ask.ask, part, read({ ...ask, [part]: { not: 'this' } })]).toEqual([ask.ask, part, null])
    }
  }
})

test('what is not a request at all is ignored', () => {
  for (const value of [null, 5, 'claim', [], {}, { ask: 'delete-everything' }, { ask: 'constructor' }, { ask: '__proto__' }]) expect(read(value)).toBeNull()
  expect(readAsk(new Uint8Array([1, 2]))).toBeNull()
})

test('parts nobody asked for are left out', () => {
  expect(read({ ask: 'seen', role: 'owner' })).toEqual({ ask: 'seen' })
})

test('nobody can be made an owner by giving them a role', () => {
  expect(read({ ask: 'role', id: 'x', role: 'owner' })).toBeNull()
  expect(read({ ask: 'invite', email: 'ravi', role: 'owner' })).toBeNull()
})

test('an invitation is for an email address or a username, in small letters', () => {
  expect(read({ ask: 'invite', email: ' Ravi@Example.com ', role: 'viewer' })).toEqual({ ask: 'invite', email: 'ravi@example.com', role: 'viewer' })
  expect(read({ ask: 'invite', email: 'Ravi_K', role: 'editor' })).toEqual({ ask: 'invite', email: 'ravi_k', role: 'editor' })
  for (const email of ['x', 'two words', 'a@b@c', `${'a'.repeat(250)}@b.in`]) expect(read({ ask: 'invite', email, role: 'viewer' })).toBeNull()
})

test('long texts and impossible numbers are refused', () => {
  expect(read({ ask: 'branch', name: 'a'.repeat(1001) })).toBeNull()
  for (const size of [-1, 1.5, '12']) expect(read({ ask: 'accept', id: 'x', size })).toBeNull()
})
