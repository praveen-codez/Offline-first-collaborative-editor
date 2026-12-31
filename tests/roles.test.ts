// The table of roles and rights, and how a person gets their role.
import { expect, test } from 'vitest'
import { suggestUsername, may, roleOf, type Right, type Role, type Rules, type User } from '../core/roles.ts'

const guest: User = { id: 'g', name: 'Asha', email: null, guest: true }
const member: User = { id: 'm', name: 'Ravi', email: 'ravi@example.com', guest: false }
const open: Rules = { owners: ['o'], owned: true, access: 'edit', guests: true }

test('each role has exactly these rights', () => {
  const rights: Right[] = ['read', 'write', 'suggest', 'settle', 'manage']
  const all: Record<Role, string> = {
    owner: 'read write suggest settle manage',
    coowner: 'read write suggest settle',
    editor: 'read write suggest',
    suggester: 'read suggest',
    viewer: 'read',
    blocked: '',
    waiting: '',
    uninvited: '',
    'guest-refused': '',
    gone: '',
  }
  for (const [role, expected] of Object.entries(all)) {
    expect([role, rights.filter((right) => may(role as Role, right)).join(' ')]).toEqual([role, expected])
  }
})

test('a role this version does not know has no rights, and neither has no role', () => {
  for (const role of ['admin', 'constructor', '', null, undefined]) expect(may(role as Role, 'read')).toBe(false)
})

test('nobody can take the owner\'s role away', () => {
  expect(roleOf({ ...member, id: 'o' }, 'blocked', { ...open, access: 'invited' })).toBe('owner')
})

test('a role given by name wins over the rule for everyone else', () => {
  expect(roleOf(member, 'blocked', open)).toBe('blocked')
  expect(roleOf(member, 'editor', { ...open, access: 'invited' })).toBe('editor')
  expect(roleOf(guest, 'editor', { ...open, access: 'invited', guests: false })).toBe('editor')
})

test('everyone else gets what the rule says', () => {
  const roles = (['edit', 'view', 'ask', 'invited'] as const).map((access) => roleOf(member, null, { ...open, access }))
  expect(roles).toEqual(['editor', 'viewer', 'waiting', 'uninvited'])
})

test('guests and strangers can be kept out, whatever the rule', () => {
  for (const access of ['edit', 'view', 'ask', 'invited'] as const) {
    expect(roleOf(guest, null, { ...open, access, guests: false })).toBe('guest-refused')
    expect(roleOf(null, null, { ...open, access, guests: false })).toBe('guest-refused')
  }
  expect(roleOf(member, null, { ...open, guests: false })).toBe('editor')
})

test('a document that never had an owner is open to everyone', () => {
  expect(roleOf(null, null, { owners: [], owned: false, access: 'invited', guests: false })).toBe('editor')
})

test('a document whose owner is known but has not come back is closed to everyone', () => {
  const closed: Rules = { owners: [], owned: true, access: 'edit', guests: true }
  for (const user of [guest, member, null]) expect(roleOf(user, null, closed)).toBe('waiting')
  expect(roleOf(member, 'editor', closed)).toBe('waiting')
})

test('a username is suggested from a name, and only if it would be allowed', () => {
  expect(suggestUsername('Asha Kumar')).toBe('asha.kumar')
  expect(suggestUsername('  Zoë  O\'Brien ')).toBe('zoe.obrien')
  expect(suggestUsername('李 Lina')).toBe('lina')
  expect(suggestUsername('李')).toBe('')
  expect(suggestUsername('A very long name that goes on and on')).toMatch(/^[a-z.]{3,30}$/)
  expect(suggestUsername('A very long name that goes on and on').endsWith('.')).toBe(false)
})
