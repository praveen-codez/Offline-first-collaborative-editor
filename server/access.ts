// One document's people and rules, kept in its room's database. It answers "what may this person do?".
import { checkClaim, createKey, exportPrivate, importPrivate, signGrant, type KeyPair } from '../core/owner.ts'
import type { Ask, PersonInfo, Review } from '../core/room-messages.ts'
import { may, roleOf, type GivenRole, type LinkAccess, type Role, type User } from '../core/roles.ts'
import { MAIN, type BranchId } from '../core/branches.ts'
import type { Grant } from '../core/doc.ts'

const MOST_PEOPLE = 500 // remembered for one document
const INVITE = 'invite:'

export interface Person {
  id: string // or "invite:<email>" until that person opens the document
  name: string
  email: string | null // or the username of a password account
  guest: boolean
  role: GivenRole | null // given by the owner
  trusted: boolean // was able to edit at some time, so changes made since are worth showing to the owner
  review: Review | null // what became of changes that were not accepted
}
type PersonRow = { id: string; name: string; email: string | null; guest: number; role: string | null; trusted: number; review: string | null }

interface Settings {
  /** The accounts that proved they hold the owner key: usually one, or a guest's several browsers. */
  owners: string[]
  ownerKey: string | null
  roomSig: string | null // the owner key's permission for this room to vouch for co-owners
  access: LinkAccess
  guests: boolean
  protectedMain: boolean
  ownersBranch: boolean
}

export class DocumentAccess {
  settings: Settings = { owners: [], ownerKey: null, roomSig: null, access: 'edit', guests: true, protectedMain: false, ownersBranch: false }
  readonly people = new Map<string, Person>()
  roomPub = '' // public half of the room's key
  private readonly sql: SqlStorage
  private room: KeyPair | null = null

  constructor(sql: SqlStorage) {
    this.sql = sql
    sql.exec('CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    sql.exec('CREATE TABLE IF NOT EXISTS people(id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT, guest INTEGER NOT NULL, role TEXT, trusted INTEGER NOT NULL, review TEXT)')
    // Changes from people who lost the right to edit while offline. The owner accepts or rejects them.
    sql.exec('CREATE TABLE IF NOT EXISTS proposals(person TEXT PRIMARY KEY, data BLOB NOT NULL)')
    // The same for branches. Main's are older, and their outcome is in `people`.
    sql.exec('CREATE TABLE IF NOT EXISTS branch_reviews(person TEXT NOT NULL, branch TEXT NOT NULL, review TEXT NOT NULL, data BLOB, PRIMARY KEY(person, branch))')
    const stored = this.read('settings')
    if (stored) this.settings = { ...this.settings, ...(JSON.parse(stored) as Partial<Settings>) }
    const key = this.read('room-key')
    if (key) this.roomPub = (JSON.parse(key) as { pub: string }).pub
    for (const row of sql.exec<PersonRow>('SELECT id, name, email, guest, role, trusted, review FROM people')) {
      this.people.set(row.id, { ...row, guest: !!row.guest, trusted: !!row.trusted, role: row.role as GivenRole | null, review: row.review as Review | null })
    }
  }

  roleOf(user: User | null): Role {
    return roleOf(user, (user && this.people.get(user.id)?.role) ?? null, this.settings)
  }

  /** The owner to show to others: an account that signed in, if there is one. */
  owner(): Person | undefined {
    const owners = this.settings.owners.flatMap((id) => this.people.get(id) ?? [])
    return owners.find(({ guest }) => !guest) ?? owners[0]
  }

  /** Remembers someone who opened the document, and gives them what was promised to their email address or username. */
  arrive(user: User): void {
    const known = this.people.get(user.id)
    if (!known && this.people.size >= MOST_PEOPLE) return
    const handle = user.email ?? user.username ?? null
    const person: Person = known ?? { id: user.id, name: user.name, email: handle, guest: user.guest, role: null, trusted: false, review: null }
    const invite = handle ? this.people.get(INVITE + handle) : undefined
    const guest = user.was ? this.people.get(user.was) : undefined
    const next = { ...person, name: user.name, email: handle }
    if (invite) {
      next.role = invite.role
      this.forget(invite.id)
    }
    // Signing in must not lose what they had as a guest in the same browser, nor let them out of being blocked.
    if (guest) {
      next.role ??= guest.role
      next.trusted ||= guest.trusted
      next.review ??= guest.review
      const { owners } = this.settings
      if (owners.includes(guest.id)) this.change({ owners: [...new Set(owners.map((id) => (id === guest.id ? user.id : id)))] })
      for (const table of ['proposals', 'branch_reviews']) this.sql.exec(`UPDATE OR IGNORE ${table} SET person = ? WHERE person = ?`, user.id, guest.id)
      this.forget(guest.id)
    }
    next.trusted ||= may(roleOf(user, next.role, this.settings), 'write')
    if (!known || JSON.stringify(known) !== JSON.stringify(next)) this.save(next)
  }

  /** After a rule changed: whoever may edit now will have changes worth keeping. */
  trustWriters(users: Iterable<User>): void {
    for (const user of users) {
      const person = this.people.get(user.id)
      if (person && !person.trusted && may(this.roleOf(user), 'write')) this.save({ ...person, trusted: true })
    }
  }

  /** Makes an account that proves it holds the owner key an owner. False if the proof is wrong. */
  async claim(user: User, docId: string, claim: Extract<Ask, { ask: 'claim' }>): Promise<boolean> {
    if (!this.people.has(user.id) || !(await checkClaim(docId, user.id, this.roomPub, claim))) return false
    const { owners } = this.settings
    this.change({ ownerKey: claim.pub, roomSig: claim.roomSig, owners: [...new Set([...owners, user.id])] })
    return true
  }

  give(id: string, role: GivenRole | null): void {
    const person = this.people.get(id)
    if (!person || this.settings.owners.includes(id)) return
    if (!role && id.startsWith(INVITE)) this.forget(id)
    else this.save({ ...person, role })
  }

  invite(email: string, role: GivenRole): void {
    const known = [...this.people.values()].find((person) => person.email === email)
    if (known) this.give(known.id, role)
    else if (this.people.size < MOST_PEOPLE) this.save({ id: INVITE + email, name: email, email, guest: false, role, trusted: false, review: null })
  }

  change(settings: Partial<Settings>): void {
    this.settings = { ...this.settings, ...settings }
    this.write('settings', JSON.stringify(this.settings))
  }

  /** What became of someone's refused changes to a branch. */
  reviewOf(id: string, branch: BranchId): Review | null {
    if (branch === MAIN) return this.people.get(id)?.review ?? null
    return (this.sql.exec<{ review: string }>('SELECT review FROM branch_reviews WHERE person = ? AND branch = ?', id, branch).toArray()[0]?.review ?? null) as Review | null
  }
  /** The refused changes themselves, while they wait. */
  proposalOf(id: string, branch: BranchId): Uint8Array | null {
    const [row] =
      branch === MAIN
        ? this.sql.exec<{ data: ArrayBuffer | null }>('SELECT data FROM proposals WHERE person = ?', id).toArray()
        : this.sql.exec<{ data: ArrayBuffer | null }>('SELECT data FROM branch_reviews WHERE person = ? AND branch = ?', id, branch).toArray()
    return row?.data ? new Uint8Array(row.data) : null
  }
  /** Keeps an outcome, and the changes if they still wait. */
  setReview(id: string, branch: BranchId, review: Review | null, data: Uint8Array | null = null): void {
    const person = this.people.get(id)
    if (!person) return
    if (branch !== MAIN) {
      if (review) this.sql.exec('INSERT OR REPLACE INTO branch_reviews(person, branch, review, data) VALUES(?, ?, ?, ?)', id, branch, review, data)
      else this.sql.exec('DELETE FROM branch_reviews WHERE person = ? AND branch = ?', id, branch)
      return
    }
    if (data) this.sql.exec('INSERT OR REPLACE INTO proposals(person, data) VALUES(?, ?)', id, data)
    else this.sql.exec('DELETE FROM proposals WHERE person = ?', id)
    if (person.review !== review) this.save({ ...person, review })
  }
  proposals(): { id: string; name: string; size: number; branch: BranchId }[] {
    return this.sql
      .exec<{ person: string; size: number; branch: string }>("SELECT person, length(data) AS size, '' AS branch FROM proposals UNION ALL SELECT person, length(data), branch FROM branch_reviews WHERE data IS NOT NULL")
      .toArray()
      .map(({ person, size, branch }) => ({ id: person, name: this.people.get(person)?.name ?? 'Someone', size, branch }))
  }

  list(): PersonInfo[] {
    return [...this.people.values()].map(({ id, name, email, guest, role }) => ({
      id, name, email, guest,
      role: roleOf({ id, name, email, guest }, role, this.settings),
      given: !!role,
      invited: id.startsWith(INVITE),
    }))
  }

  /** The room's own key, made once. It vouches for co-owners, after the owner key has vouched for it. */
  async roomKey(): Promise<KeyPair> {
    if (this.room) return this.room
    const stored = this.read('room-key')
    if (stored) {
      const { priv, pub } = JSON.parse(stored) as { priv: string; pub: string }
      return (this.room = { priv: await importPrivate(priv), pub })
    }
    const made = await createKey()
    const priv = await exportPrivate(made.priv)
    if (this.read('room-key')) return this.roomKey() // another connection made one meanwhile
    this.write('room-key', JSON.stringify({ priv, pub: made.pub }))
    this.roomPub = made.pub
    return (this.room = made)
  }

  async grant(docId: string, device: string, user: string): Promise<Grant | null> {
    const { ownerKey, roomSig } = this.settings
    return ownerKey && roomSig ? signGrant(await this.roomKey(), ownerKey, roomSig, docId, device, user) : null
  }

  private save(person: Person): void {
    const { id, name, email, guest, role, trusted, review } = person
    this.sql.exec('INSERT OR REPLACE INTO people(id, name, email, guest, role, trusted, review) VALUES(?, ?, ?, ?, ?, ?, ?)', id, name, email, Number(guest), role, Number(trusted), review)
    this.people.set(id, person)
  }
  private forget(id: string): void {
    this.sql.exec('DELETE FROM people WHERE id = ?', id)
    this.people.delete(id)
  }
  private read(key: string): string | null {
    return this.sql.exec<{ value: string }>('SELECT value FROM settings WHERE key = ?', key).toArray()[0]?.value ?? null
  }
  private write(key: string, value: string): void {
    this.sql.exec('INSERT OR REPLACE INTO settings(key, value) VALUES(?, ?)', key, value)
  }
}
