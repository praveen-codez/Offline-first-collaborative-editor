// The people and rules of one document, on a real SQLite database but without a server.
import { expect, test } from 'vitest'
import { createKey, createOwnerKey, exportPrivate, signClaim, type Owner } from '../../core/owner.ts'
import type { User } from '../../core/roles.ts'
import { DocumentAccess } from '../../server/access/access.ts'
import { MOST_PEOPLE } from '../../server/access/members.ts'
import type { Sql } from '../../server/sql.ts'
import { memorySql } from '../auth/sql.ts'

const account = (id: string, more: Partial<User> = {}): User => ({ id, name: id, email: `${id}@example.com`, guest: false, ...more })
const guest = (id: string): User => ({ id, name: id, email: null, guest: true })
const praveen = account('praveen')
const ravi = account('ravi')
const asha = guest('asha')

async function claim(access: DocumentAccess, key: Owner, user: User): Promise<boolean> {
  access.arrive(user)
  const { pub } = await access.rules.roomKey()
  return access.claim(user, key.docId, { ask: 'claim', pub: key.pub, ...(await signClaim(key, user.id, pub)) })
}
async function owned(sql: Sql = memorySql()): Promise<{ access: DocumentAccess; key: Owner; sql: Sql }> {
  const [access, key] = [new DocumentAccess(sql), await createOwnerKey()]
  expect(await claim(access, key, praveen)).toBe(true)
  return { access, key, sql }
}

test('a document becomes private the first time its owner opens it', async () => {
  const { access } = await owned()
  access.arrive(ravi)
  expect([praveen, ravi, asha].map((user) => access.roleOf(user))).toEqual(['owner', 'waiting', 'guest-refused'])
})

test('claiming again leaves the rules as the owner set them', async () => {
  const { access, key } = await owned()
  access.rules.change({ access: 'view', guests: true })
  expect(await claim(access, key, praveen)).toBe(true)
  expect(access.roleOf(asha)).toBe('viewer')
})

test('only an account with the right key can claim a document', async () => {
  const [access, key] = [new DocumentAccess(memorySql()), await createOwnerKey()]
  expect(await claim(access, key, asha)).toBe(false)
  expect(await claim(access, { ...(await createOwnerKey()), docId: key.docId }, praveen)).toBe(false)
  expect(access.roleOf(praveen)).toBe('editor') // it still has no owner
})

test('a document given away has one owner, and the first key counts no more', async () => {
  const { access, key } = await owned()
  access.arrive(ravi)
  access.arrive(asha)
  expect(access.transfer(praveen.id)).toBe(false) // it is theirs
  expect(access.transfer(asha.id)).toBe(false) // a guest
  expect(access.transfer('nobody')).toBe(false)
  expect(access.transfer(ravi.id)).toBe(true)
  expect([praveen, ravi].map((user) => access.roleOf(user))).toEqual(['coowner', 'owner'])
  expect(await claim(access, key, praveen)).toBe(false)
  expect(await claim(access, key, account('finder'))).toBe(false)
  expect(await access.rules.grant(key.docId, 'device', ravi.id)).not.toBe(null)
})

test('a deleted document is closed to all but its owner, and once erased to everyone', async () => {
  const { access, sql } = await owned()
  access.arrive(ravi)
  access.give(ravi.id, 'coowner')
  access.lifetime.delete(1000)
  expect([praveen, ravi, asha].map((user) => access.roleOf(user))).toEqual(['owner', 'gone', 'gone'])
  expect(new DocumentAccess(sql).lifetime.deleted).toBe(1000)
  access.lifetime.restore()
  expect(access.roleOf(ravi)).toBe('coowner')
  access.lifetime.delete(2000)
  access.lifetime.markErased()
  expect([praveen, ravi, null].map((user) => access.roleOf(user))).toEqual(['gone', 'gone', 'gone'])
  access.lifetime.restore()
  expect(new DocumentAccess(sql).roleOf(praveen)).toBe('gone')
})

test('nobody can give the owner another role', async () => {
  const { access } = await owned()
  access.give(praveen.id, 'blocked')
  expect(access.roleOf(praveen)).toBe('owner')
})

test('an invitation waits for a Google address or for a username', async () => {
  const { access } = await owned()
  access.members.invite('ravi@example.com', 'editor')
  access.members.invite('meena', 'viewer')
  expect(access.list().filter(({ invited }) => invited).length).toBe(2)
  const meena = account('m1', { email: null, username: 'meena' })
  for (const user of [ravi, meena]) access.arrive(user)
  expect([ravi, meena].map((user) => access.roleOf(user))).toEqual(['editor', 'viewer'])
  expect(access.list().filter(({ invited }) => invited).length).toBe(0)
})

test('someone with Google and a username is found by either', async () => {
  const { access } = await owned()
  const both = account('b', { username: 'binu' })
  access.arrive(both)
  access.members.invite('binu', 'viewer')
  expect(access.roleOf(both)).toBe('viewer')
  access.members.invite('b@example.com', 'editor')
  expect(access.roleOf(both)).toBe('editor')
  expect(access.list().filter(({ invited }) => invited)).toEqual([])
})

test('an invitation for an account stays with it, whatever its username becomes', async () => {
  const { access } = await owned()
  access.members.inviteAccount('r1', 'ravi', 'editor')
  expect(access.list().filter(({ invited }) => invited)).toMatchObject([{ name: 'ravi', username: 'ravi', email: null, role: 'editor' }])
  // Ravi renamed himself before he came, and somebody else took his old name.
  const newcomer = account('m1', { email: null, username: 'ravi' })
  const renamed = account('r1', { email: null, username: 'ravi2' })
  access.arrive(newcomer)
  expect(access.roleOf(newcomer)).toBe('waiting')
  access.arrive(renamed)
  expect(access.roleOf(renamed)).toBe('editor')
  expect(access.list().filter(({ invited }) => invited)).toEqual([])
})

test('inviting an account that is here already gives it the role at once', async () => {
  const { access } = await owned()
  access.arrive(ravi)
  access.members.inviteAccount(ravi.id, 'ravi@example.com', 'viewer')
  expect(access.roleOf(ravi)).toBe('viewer')
  expect(access.list().filter(({ invited }) => invited)).toEqual([])
})

test('an invitation for an account can be taken back', async () => {
  const { access } = await owned()
  access.members.inviteAccount(ravi.id, 'ravi', 'editor')
  const [invitation] = access.list().filter(({ invited }) => invited)
  access.give(invitation!.id, null)
  access.arrive(ravi)
  expect(access.roleOf(ravi)).toBe('waiting')
})

test('an invitation can be taken back', async () => {
  const { access } = await owned()
  access.members.invite('ravi@example.com', 'editor')
  access.give('invite:ravi@example.com', null)
  access.arrive(ravi)
  expect(access.roleOf(ravi)).toBe('waiting')
})

test('a guest who signs in keeps their place, also a blocked one', async () => {
  const { access } = await owned()
  access.rules.change({ access: 'edit', guests: true })
  access.arrive(asha)
  access.give(asha.id, 'blocked')
  access.refused.set(asha.id, 'b1', 'pending', new Uint8Array([1, 2]))
  const signedIn = account('asha2', { was: asha.id })
  access.arrive(signedIn)
  expect(access.roleOf(signedIn)).toBe('blocked')
  expect(access.refused.reviewOf('asha2', 'b1')).toBe('pending')
  expect([...access.refused.dataOf('asha2', 'b1')!]).toEqual([1, 2])
  expect(access.list().map(({ id }) => id)).not.toContain(asha.id)
})

test('whoever could edit once is remembered for it', async () => {
  const { access } = await owned()
  access.arrive(ravi)
  expect(access.members.get(ravi.id)?.trusted).toBe(false)
  access.rules.change({ access: 'edit' })
  access.trustWriters([ravi])
  access.rules.change({ access: 'invited' })
  expect(access.members.get(ravi.id)?.trusted).toBe(true)
})

test('refused changes are kept for each branch, until the owner decides', async () => {
  const { access } = await owned()
  access.arrive(ravi)
  access.refused.set(ravi.id, '', 'pending', new Uint8Array([1]))
  access.refused.set(ravi.id, 'b1', 'pending', new Uint8Array([2, 3]))
  expect(access.refused.waiting()).toEqual([{ id: 'ravi', size: 1, branch: '' }, { id: 'ravi', size: 2, branch: 'b1' }])
  access.refused.set(ravi.id, '', 'accepted')
  expect([access.refused.reviewOf(ravi.id, ''), access.refused.dataOf(ravi.id, '')]).toEqual(['accepted', null])
  access.refused.set(ravi.id, '', null)
  expect(access.refused.reviewOf(ravi.id, '')).toBe(null)
  expect(access.refused.waiting().length).toBe(1)
})

test('everything is still there after the room slept', async () => {
  const { access, sql } = await owned()
  access.arrive(ravi)
  access.give(ravi.id, 'coowner')
  access.refused.set(ravi.id, 'b1', 'rejected')
  const again = new DocumentAccess(sql)
  expect([praveen, ravi, asha].map((user) => again.roleOf(user))).toEqual(['owner', 'coowner', 'guest-refused'])
  expect(again.refused.reviewOf(ravi.id, 'b1')).toBe('rejected')
  expect(again.rules.roomPub).toBe(access.rules.roomPub)
})

test('strangers cannot fill the list and keep out people the owner wants', async () => {
  const { access } = await owned()
  access.members.invite('ravi@example.com', 'editor')
  access.arrive(asha)
  expect(access.list().map(({ id }) => id)).not.toContain(asha.id) // turned away at the door
  for (let i = 0; i < MOST_PEOPLE + 5; i++) access.arrive(account(`stranger${i}`))
  expect(access.list().length).toBe(MOST_PEOPLE)
  expect(access.list().map(({ id }) => id)).toContain(`stranger${MOST_PEOPLE + 4}`)
  access.arrive(ravi)
  expect([praveen, ravi].map((user) => access.roleOf(user))).toEqual(['owner', 'editor'])
})

/* Rooms from before the accounts were written again. */

/** The tables as they were, with an owner, somebody blocked and somebody's refused changes. */
async function oldRoom(owner: Owner | null): Promise<{ sql: Sql; roomPub: string }> {
  const sql = memorySql()
  sql.exec('CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  sql.exec('CREATE TABLE people(id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT, guest INTEGER NOT NULL, role TEXT, trusted INTEGER NOT NULL, review TEXT)')
  sql.exec('CREATE TABLE proposals(person TEXT PRIMARY KEY, data BLOB NOT NULL)')
  sql.exec('CREATE TABLE branch_reviews(person TEXT NOT NULL, branch TEXT NOT NULL, review TEXT NOT NULL, data BLOB, PRIMARY KEY(person, branch))')
  const room = await createKey()
  sql.exec('INSERT INTO settings VALUES(?, ?)', 'room-key', JSON.stringify({ priv: await exportPrivate(room.priv), pub: room.pub }))
  if (owner) {
    const { roomSig } = await signClaim(owner, 'old-id', room.pub)
    sql.exec('INSERT INTO settings VALUES(?, ?)', 'settings', JSON.stringify({ owners: ['old-id'], ownerKey: owner.pub, roomSig, access: 'edit', guests: true, protectedMain: true, ownersBranch: false }))
    sql.exec("INSERT INTO people VALUES('old-id', 'Praveen', 'praveen@example.com', 0, NULL, 1, NULL), ('ravi', 'Ravi', NULL, 0, 'coowner', 1, 'pending')")
    sql.exec("INSERT INTO proposals VALUES('ravi', x'01')")
  }
  return { sql, roomPub: room.pub }
}
const tables = (sql: Sql) => sql.exec("SELECT name FROM sqlite_master WHERE type = 'table'").toArray().map(({ name }) => name)

test('an old document that had an owner stays closed until that owner opens it', async () => {
  const key = await createOwnerKey()
  const { sql, roomPub } = await oldRoom(key)
  const access = new DocumentAccess(sql)
  for (const user of [ravi, praveen]) access.arrive(user)
  expect([ravi, praveen, asha, null].map((user) => access.roleOf(user))).toEqual(['waiting', 'waiting', 'waiting', 'waiting'])
  expect(access.refused.waiting()).toEqual([])
  expect(tables(sql)).not.toContain('people')
  expect(tables(sql)).not.toContain('settings')

  const again = new DocumentAccess(sql) // and it stays so
  expect(again.roleOf(ravi)).toBe('waiting')
  expect(again.rules.roomPub).toBe(roomPub)
  expect(await claim(again, key, praveen)).toBe(true)
  expect([praveen, ravi, asha].map((user) => again.roleOf(user))).toEqual(['owner', 'waiting', 'guest-refused'])
})

test('an old document that never had an owner stays open', async () => {
  const { sql } = await oldRoom(null)
  const access = new DocumentAccess(sql)
  expect([ravi, asha, null].map((user) => access.roleOf(user))).toEqual(['editor', 'editor', 'editor'])
  expect(new DocumentAccess(sql).roleOf(asha)).toBe('editor')
})
