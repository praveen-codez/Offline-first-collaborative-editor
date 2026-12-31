// Who may do what in a document. The server decides with this file; pages use it only to show the result.

/** One person in one document has one of these. The owner can give the middle five by name. */
export type Role = 'owner' | GivenRole | 'waiting' | 'uninvited' | 'guest-refused' | 'gone'
export type GivenRole = 'coowner' | 'editor' | 'suggester' | 'viewer' | 'blocked'
export const GIVEN_ROLES: readonly GivenRole[] = ['coowner', 'editor', 'suggester', 'viewer', 'blocked']

/**
 * read: see the text, its history and who is here.
 * write: change the text.
 * suggest: start a branch of one's own, change it, and ask for it to be merged.
 * settle: choose between versions, decide on offline changes, and see the list of people.
 * manage: give roles, and set the rules of the document.
 */
export type Right = 'read' | 'write' | 'suggest' | 'settle' | 'manage'

const RIGHTS: Record<Role, readonly Right[]> = {
  owner: ['read', 'write', 'suggest', 'settle', 'manage'],
  coowner: ['read', 'write', 'suggest', 'settle'],
  editor: ['read', 'write', 'suggest'],
  suggester: ['read', 'suggest'],
  viewer: ['read'],
  blocked: [],
  waiting: [], // opened the link, and the owner has to let them in
  uninvited: [], // only people the owner chose may open it
  'guest-refused': [], // has to sign in first
  gone: [], // the owner deleted it
}

/** Whether a role includes a right. No role, or one that this version does not know, includes none. */
export function may(role: Role | null | undefined, right: Right): boolean {
  return !!role && Object.hasOwn(RIGHTS, role) && RIGHTS[role].includes(right)
}

/** What someone gets who has only the link: edit, view, wait to be let in, or nothing. */
export type LinkAccess = 'edit' | 'view' | 'ask' | 'invited'
export const LINK_ACCESS: readonly LinkAccess[] = ['edit', 'view', 'ask', 'invited']
const ROLE_BY_LINK: Record<LinkAccess, Role> = { edit: 'editor', view: 'viewer', ask: 'waiting', invited: 'uninvited' }

/** What the owner decided about everyone at once. */
export interface Rules {
  owners: readonly string[] // account IDs
  owned: boolean // somebody has proved that it is theirs. It stays true, also while there is no account for them
  access: LinkAccess
  guests: boolean // whether people without an account may use the link
}

/** Someone who uses the site: with an account, or a guest who only gave a name. */
export interface User {
  id: string
  name: string
  email: string | null // proven by Google; null for everybody else
  guest: boolean
  username?: string // if they have a password
  was?: string // the guest they were in this browser before signing in
  ink?: number // the colour they chose, 0 to 9. Without one, it follows from the name
}
/** It cannot hold an "@", so it is never taken for an email address. */
export const USERNAME = /^[a-z0-9_.-]{3,30}$/
/** A username made from a name, to offer when someone has none yet. '' if nothing allowed is left of it. */
export function suggestUsername(name: string): string {
  const plain = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase() // "Zoë" becomes "zoe"
  const made = plain.replace(/[^a-z0-9\s._-]/g, '').trim().replace(/\s+/g, '.').slice(0, 30).replace(/[._-]+$/, '')
  return USERNAME.test(made) ? made : ''
}
/** What an owner can invite someone by: an address only if it is proven, or it would let in whoever typed it. */
export const handlesOf = ({ email, username }: { email: string | null; username?: string | null }): string[] => [email, username].flatMap((handle) => handle?.toLowerCase() ?? [])

/** A person's role. The first line that fits decides. */
export function roleOf(user: User | null, given: GivenRole | null, { owners, owned, access, guests }: Rules): Role {
  if (!owned) return 'editor' // nobody could have set any rules
  if (!owners.length) return 'waiting' // it is somebody's, and they have to come back first
  if (user && owners.includes(user.id)) return 'owner'
  if (given) return given
  if (!guests && (!user || user.guest)) return 'guest-refused'
  return ROLE_BY_LINK[access]
}
