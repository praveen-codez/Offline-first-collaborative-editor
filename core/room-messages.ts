// What a page and a document's room say to each other, apart from the text itself: requests one way, and the
// state of people, rules and branches the other way.
import type { BranchId, BranchInfo } from './branches.ts'
import type { Grant } from './doc.ts'
import { isLinkCode, LINK_DAYS, LINK_RIGHTS, type LinkInfo, type LinkRight } from './links.ts'
import type { RequestInfo } from './requests.ts'
import { GIVEN_ROLES, LINK_ACCESS, USERNAME, type GivenRole, type LinkAccess, type Role } from './roles.ts'

/* From the room */

/** What became of changes the room did not accept from someone. */
export type Review = 'pending' | 'accepted' | 'rejected' | 'too-big'

export interface PersonInfo {
  id: string
  name: string
  email: string | null // proven by Google
  username: string | null
  guest: boolean
  role: Role
  given: boolean // the owner gave this role by name
  invited: boolean // and they have not opened the document yet
}

/** Sent to each page whenever something in it changes. Everyone gets only what they may know. */
export interface RoomState {
  you: { id: string | null; role: Role; review: Review | null }
  owner: { name: string; email: string | null; username: string | null } | null
  access: LinkAccess
  guests: boolean
  here: { connection: number; name: string; role: Role }[] // on the same branch
  elsewhere: { branch: BranchId; name: string }[] // people who have another branch open
  branches: BranchInfo[]
  requests: RequestInfo[] // merge requests, oldest first
  protectedMain: boolean // only the owner and co-owners change main directly
  ownersBranch: boolean // only the owner and co-owners start branches
  noBranch: boolean // the address names a branch that this document does not have
  inks: Record<string, number> // colours that people here chose, by their name
  people: PersonInfo[] // only for the owner and co-owners
  links: LinkInfo[] // only for the owner
  /** The public page while there is one, and the version of the text it holds. Only for the owner. */
  published: { name: string; version: string } | null
  proposals: { id: string; name: string; size: number; branch: BranchId }[] // only for the owner and co-owners
  roomKey: string // public key the owner key must sign before the room can vouch for co-owners
  signed: boolean // that has been done
  deleted: number | null // for the owner: when the deleted document will be erased
  keyRetired: boolean // the document was given to somebody else, so the owner key proves nothing any more
}

/** Something the owner, a co-owner or an invited person did to the document's access, for its activity log. */
export type Deed =
  | { did: 'claim' } // became the owner by proving it holds the owner key
  | { did: 'role'; who: string; role: GivenRole | null } // null: back to what everyone else gets
  | { did: 'invite'; who: string; role: GivenRole } // an email address or a username
  | { did: 'joined'; who: string } // an invited person opened it for the first time
  | { did: 'access'; access: LinkAccess }
  | { did: 'guests'; on: boolean }
  | { did: 'protect'; on: boolean }
  | { did: 'owners-branch'; on: boolean }
  | { did: 'accept' | 'reject'; who: string; branch: string } // changes made by someone after they lost the right
  | { did: 'transfer'; who: string }
  | { did: 'delete' }
  | { did: 'restore' }
  | { did: 'publish'; again: boolean }
  | { did: 'unpublish' }
  | { did: 'link'; label: string; access: LinkRight }
  | { did: 'link-off'; label: string; removed: boolean }
  | { did: 'joined-link'; who: string; label: string } // someone got access by a share link

/** One line of the activity log. Names are as they were then. */
export interface Happening {
  n: number // the order in which things happened
  at: number // only to be shown: clocks differ, so never to order anything
  by: string
  deed: Deed
}

export type FromServer =
  | { state: RoomState }
  | { grant: Grant }
  | { branched: BranchId } // it is ready to open
  | { refused: 'name' | 'many' } // why there is no new, reopened or renamed branch
  | { text: BranchId } // the message after this one is the whole text of that branch
  | { unmerged: BranchId } // it holds something that the branch it was merged into lacks, so it stays open
  | { updated: boolean } // false: there was nothing new
  | { invite: InviteAnswer } // what became of an invitation, to the one who sent it
  | { linkFull: true } // there is no room for another share link
  | { publish: PublishAnswer }
  | { activity: Happening[] } // newest first, only for the owner and co-owners

/**
 * added: a new invitation. changed: that name was in the list, and has the new role. owner: it is the owner's own.
 * unknown: nobody has that username. full: the list of people has no room. many: too many names asked about.
 */
export interface InviteAnswer {
  who: string // as it was asked, to match the answer to the question
  outcome: 'added' | 'changed' | 'owner' | 'unknown' | 'full' | 'many'
}

/** stale: the text is not what the owner looked at. blocked: whoever runs the site took the page down. */
export type PublishAnswer = 'done' | 'stale' | 'too-big' | 'blocked'

/* From a page. `look`, `accept`, `reject`, `seen`, `branch`, `update` and `request` are about the branch it has open. */

export type Ask =
  | { ask: 'claim'; pub: string; sig: string; roomSig: string }
  | { ask: 'key'; pub: string }
  | { ask: 'role'; id: string; role: GivenRole | null } // null: back to what everyone else gets
  | { ask: 'delete'; title: string } // the title as the owner typed it, to be sure
  | { ask: 'restore' }
  | { ask: 'transfer'; id: string } // makes someone else the owner, and the owner a co-owner
  | { ask: 'invite'; email: string; role: GivenRole } // an email address or a username
  | { ask: 'access'; access: LinkAccess }
  | { ask: 'guests'; on: boolean }
  | { ask: 'activity' } // the log of who changed what about access
  | { ask: 'link-make'; label: string; access: LinkRight; guests: boolean; days: number }
  | { ask: 'link-off'; code: string; remove: boolean } // remove: also take away what it gave
  | { ask: 'publish'; version: string } // main as the owner looked at it, as core/publish.ts counts versions
  | { ask: 'unpublish' }
  | { ask: 'look'; id: string }
  | { ask: 'accept'; id: string; size: number } // the size as it was looked at, in case it has grown
  | { ask: 'reject'; id: string; size: number }
  | { ask: 'seen' }
  | { ask: 'branch'; name: string } // a copy of the branch this page has open
  | { ask: 'update' } // brings in what is new on the branch this one was copied from
  | { ask: 'fetch'; id: BranchId } // the whole text of a branch, to merge it into the open one
  | { ask: 'close'; id: BranchId; closed: boolean }
  | { ask: 'rename'; id: BranchId; name: string }
  | { ask: 'protect'; on: boolean }
  | { ask: 'owners-branch'; on: boolean }
  | { ask: 'request'; message: string } // to merge the branch this page has open
  | { ask: 'withdraw'; n: number }
  | { ask: 'decline'; n: number; reason: string }
  | { ask: 'merged'; id: BranchId; close: boolean } // the server checks that it is so

/** Reads one part of a request. Undefined if it is not what it should be. */
type Reader<T> = (value: unknown) => T | undefined
type PartsOf<K extends Ask['ask']> = Omit<Extract<Ask, { ask: K }>, 'ask'>

const text: Reader<string> = (value) => (typeof value === 'string' && value.length <= 1000 ? value : undefined)
const yesNo: Reader<boolean> = (value) => (typeof value === 'boolean' ? value : undefined)
const count: Reader<number> = (value) => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : undefined)
const givenRole: Reader<GivenRole> = (value) => GIVEN_ROLES.find((role) => role === value)
const linkAccess: Reader<LinkAccess> = (value) => LINK_ACCESS.find((access) => access === value)
const handle: Reader<string> = (value) => {
  const who = typeof value === 'string' && value.length <= 254 ? value.trim().toLowerCase() : ''
  return /^[^\s@]+@[^\s@]+$/.test(who) || USERNAME.test(who) ? who : undefined
}

/** Every request with its parts. TypeScript complains if one is missing here, or read as the wrong kind. */
const PARTS: { [K in Ask['ask']]: { [P in keyof PartsOf<K>]: Reader<PartsOf<K>[P]> } } = {
  claim: { pub: text, sig: text, roomSig: text },
  key: { pub: text },
  role: { id: text, role: (value) => (value === null ? null : givenRole(value)) },
  delete: { title: text },
  restore: {},
  transfer: { id: text },
  invite: { email: handle, role: givenRole },
  access: { access: linkAccess },
  guests: { on: yesNo },
  activity: {},
  publish: { version: (value) => (typeof value === 'string' && /^[0-9a-f]{64}$/.test(value) ? value : undefined) },
  unpublish: {},
  'link-make': { label: text, access: (value) => LINK_RIGHTS.find((right) => right === value), guests: yesNo, days: (value) => LINK_DAYS.find((days) => days === value) },
  'link-off': { code: (value) => (typeof value === 'string' && isLinkCode(value) ? value : undefined), remove: yesNo },
  look: { id: text },
  accept: { id: text, size: count },
  reject: { id: text, size: count },
  seen: {},
  branch: { name: text },
  update: {},
  fetch: { id: text },
  close: { id: text, closed: yesNo },
  rename: { id: text, name: text },
  protect: { on: yesNo },
  'owners-branch': { on: yesNo },
  request: { message: text },
  withdraw: { n: count },
  decline: { n: count, reason: text },
  merged: { id: text, close: yesNo },
}

/** Reads what a page asks for. Null if it is not exactly something a page may ask. */
export function readAsk(data: Uint8Array): Ask | null {
  let sent: Record<string, unknown> | null
  try {
    sent = JSON.parse(new TextDecoder().decode(data)) as Record<string, unknown> | null
  } catch {
    return null
  }
  const ask = sent?.ask
  if (!sent || typeof ask !== 'string' || !Object.hasOwn(PARTS, ask)) return null
  const read: Record<string, unknown> = { ask }
  for (const [part, reader] of Object.entries(PARTS[ask as Ask['ask']]) as [string, Reader<unknown>][]) {
    read[part] = reader(sent[part])
    if (read[part] === undefined) return null
  }
  return read as Ask
}

export const packJson = (value: Ask | FromServer): Uint8Array => new TextEncoder().encode(JSON.stringify(value))
