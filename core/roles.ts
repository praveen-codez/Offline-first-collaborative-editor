// Who may do what in a document, and the messages about it. The server decides; pages only show the result.
import type { BranchId, BranchInfo } from './branches.ts'
import type { Grant } from './doc.ts'

/** Roles an owner can give. Without one, a person gets whatever the document's `access` says. */
export type GivenRole = 'coowner' | 'editor' | 'viewer' | 'blocked'
export type Role = 'owner' | GivenRole | 'waiting' | 'uninvited' | 'guest-refused'
/** What people without a given role may do. */
export type Access = 'edit' | 'view' | 'ask' | 'invited'

export const GIVEN_ROLES: readonly GivenRole[] = ['coowner', 'editor', 'viewer', 'blocked']
export const ACCESSES: readonly Access[] = ['edit', 'view', 'ask', 'invited']

export const canSettle = (role: Role): boolean => role === 'owner' || role === 'coowner'
export const canWrite = (role: Role): boolean => canSettle(role) || role === 'editor'
export const canRead = (role: Role): boolean => canWrite(role) || role === 'viewer'

/** Someone who signed in with Google, or a guest who only gave a name. */
export interface User {
  id: string
  name: string
  email: string | null // checked by Google; null for guests
  guest: boolean
  was?: string // the guest they were in this browser before signing in
}

export function roleOf(
  user: User | null,
  given: GivenRole | null,
  { owners, access, guests }: { owners: readonly string[]; access: Access; guests: boolean },
): Role {
  if (!owners.length) return 'editor' // nobody can set rules for a document without an owner
  if (user && owners.includes(user.id)) return 'owner'
  if (given) return given
  if (!guests && (!user || user.guest)) return 'guest-refused'
  return ({ edit: 'editor', view: 'viewer', ask: 'waiting', invited: 'uninvited' } as const)[access]
}

// `look`, `accept`, `reject`, `seen`, `branch` and `update` are about the branch the page has open.

/** What happened to changes the server did not accept from someone. */
export type Review = 'pending' | 'accepted' | 'rejected' | 'too-big'

export interface PersonInfo {
  id: string
  name: string
  email: string | null
  guest: boolean
  role: Role
  given: boolean // the owner gave this role, rather than `access`
  invited: boolean // by email, and they have not opened the document yet
}
/** Sent to each page whenever something in it changes. Everyone sees only what they may. */
export interface RoomState {
  you: { id: string | null; role: Role; review: Review | null }
  owner: { name: string; email: string | null } | null
  access: Access
  guests: boolean
  here: { connection: number; name: string; role: Role }[] // on the same branch
  branches: BranchInfo[]
  noBranch: boolean // the address names a branch that this document does not have
  people: PersonInfo[] // only for the owner and co-owners
  proposals: { id: string; name: string; size: number; branch: BranchId }[] // only for the owner and co-owners
  roomKey: string // public key the owner key must sign before the room can vouch for co-owners
  signed: boolean // that has been done
}

export type Ask =
  | { ask: 'claim'; pub: string; sig: string; roomSig: string }
  | { ask: 'key'; pub: string }
  | { ask: 'role'; id: string; role: GivenRole | null }
  | { ask: 'invite'; email: string; role: GivenRole }
  | { ask: 'access'; access: Access; guests: boolean }
  | { ask: 'look'; id: string }
  | { ask: 'accept' | 'reject'; id: string; size: number } // the size as it was looked at, in case it has grown
  | { ask: 'seen' }
  | { ask: 'branch'; name: string } // a copy of the branch this page has open
  | { ask: 'update' } // brings in what is new on the branch this one was copied from
  | { ask: 'fetch'; id: BranchId } // the whole text of a branch, to merge it into the open one
  | { ask: 'close'; id: BranchId; closed: boolean }

export type FromServer =
  | { state: RoomState }
  | { grant: Grant }
  | { branched: BranchId } // it is ready to open
  | { refused: 'name' | 'many' } // why there is no new or reopened branch
  | { updated: boolean } // false: there was nothing new

const isText = (value: unknown, most = 1000): value is string => typeof value === 'string' && value.length <= most

/** Reads what a page asks for. Null if it is not something a page may ask. */
export function readAsk(data: Uint8Array): Ask | null {
  try {
    const { ask, pub, sig, roomSig, id, role, email, access, guests, size, name, closed } = JSON.parse(new TextDecoder().decode(data)) as Record<string, unknown>
    const isRole = GIVEN_ROLES.includes(role as GivenRole)
    switch (ask) {
      case 'claim': return isText(pub) && isText(sig) && isText(roomSig) ? { ask, pub, sig, roomSig } : null
      case 'key': return isText(pub) ? { ask, pub } : null
      case 'role': return isText(id) && (isRole || role === null) ? { ask, id, role: role as GivenRole | null } : null
      case 'invite': return isText(email, 254) && /^[^\s@]+@[^\s@]+$/.test(email.trim()) && isRole ? { ask, email: email.trim().toLowerCase(), role: role as GivenRole } : null
      case 'access': return ACCESSES.includes(access as Access) && typeof guests === 'boolean' ? { ask, access: access as Access, guests } : null
      case 'look': case 'fetch': return isText(id) ? { ask, id } : null
      case 'accept': case 'reject': return isText(id) && typeof size === 'number' ? { ask, id, size } : null
      case 'seen': case 'update': return { ask }
      case 'branch': return isText(name) ? { ask, name } : null
      case 'close': return isText(id) && typeof closed === 'boolean' ? { ask, id, closed } : null
      default: return null
    }
  } catch {
    return null
  }
}

export const packJson = (value: Ask | FromServer): Uint8Array => new TextEncoder().encode(JSON.stringify(value))
