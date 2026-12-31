// Share links, on a real SQLite database but without a server.
import { expect, test } from 'vitest'
import { linkHash, MOST_LINKS, splitLink } from '../../core/links.ts'
import { createOwnerKey, signClaim } from '../../core/owner.ts'
import type { User } from '../../core/roles.ts'
import { DocumentAccess } from '../../server/access/access.ts'
import { memorySql } from '../auth/sql.ts'

const account = (id: string): User => ({ id, name: id, email: `${id}@example.com`, guest: false })
const guest = (id: string): User => ({ id, name: id, email: null, guest: true })
const DAY = 24 * 60 * 60 * 1000

async function owned(): Promise<DocumentAccess> {
  const [access, key, owner] = [new DocumentAccess(memorySql()), await createOwnerKey(), account('praveen')]
  access.arrive(owner)
  const { pub } = await access.rules.roomKey()
  await access.claim(owner, key.docId, { ask: 'claim', pub: key.pub, ...(await signClaim(key, owner.id, pub)) })
  return access
}

test('the code is read from the address, and only a whole one', () => {
  const [docId, code] = ['a'.repeat(32), 'b'.repeat(22)]
  expect(splitLink(linkHash(docId, code))).toEqual({ place: docId, code })
  expect(splitLink(`#${docId}~short`)).toEqual({ place: docId, code: null })
  expect(splitLink(`#${docId}`)).toEqual({ place: docId, code: null })
})

test('a link lets someone in, with what it says', async () => {
  const access = await owned()
  const code = access.links.make('Judges', 'view', false, 0, 0)!
  expect(access.join(account('ravi'), code, 0)).toBe(true)
  expect(access.roleOf(account('ravi'))).toBe('viewer')
  expect(access.links.list()[0]!.joined).toBe(1)
})

test('guests only by a link that allows them', async () => {
  const access = await owned()
  expect(access.join(guest('asha'), access.links.make('', 'edit', false, 0, 0)!, 0)).toBe(false)
  expect(access.join(guest('asha'), access.links.make('', 'edit', true, 0, 0)!, 0)).toBe(true)
  expect(access.roleOf(guest('asha'))).toBe('editor')
})

test('a link never lowers a role or lifts a block', async () => {
  const access = await owned()
  const [ravi, binu] = [account('ravi'), account('binu')]
  for (const user of [ravi, binu]) access.arrive(user)
  access.give(ravi.id, 'editor')
  access.give(binu.id, 'blocked')
  expect(access.join(ravi, access.links.make('', 'view', false, 0, 0)!, 0)).toBe(false)
  expect(access.join(binu, access.links.make('', 'edit', false, 0, 0)!, 0)).toBe(false)
  expect([ravi, binu].map((user) => access.roleOf(user))).toEqual(['editor', 'blocked'])
})

test('an ended or turned off link lets nobody in', async () => {
  const access = await owned()
  const short = access.links.make('', 'view', false, 1, 0)!
  expect(access.join(account('ravi'), short, DAY)).toBe(false)
  const off = access.links.make('', 'view', false, 0, 0)!
  access.turnOff(off, false)
  expect(access.join(account('ravi'), off, 0)).toBe(false)
})

test('turning a link off can take back what it gave', async () => {
  const access = await owned()
  const code = access.links.make('', 'edit', false, 0, 0)!
  const [ravi, asha] = [account('ravi'), account('asha')]
  for (const user of [ravi, asha]) access.join(user, code, 0)
  access.give(asha.id, 'coowner') // chosen by name since, so it stays
  access.turnOff(code, true)
  expect([ravi, asha].map((user) => access.roleOf(user))).toEqual(['waiting', 'coowner'])
})

test('there is an end to the number of links', async () => {
  const access = await owned()
  for (let i = 0; i < MOST_LINKS; i++) expect(access.links.make('', 'view', false, 0, 0)).not.toBeNull()
  expect(access.links.make('', 'view', false, 0, 0)).toBeNull()
})
