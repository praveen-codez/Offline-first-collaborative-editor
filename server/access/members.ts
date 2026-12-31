// The people of one document: everyone who opened it, and everyone invited who has not.
import { handlesOf, type GivenRole, type User } from '../../core/roles.ts'
import type { Sql } from '../sql.ts'

export const MOST_PEOPLE = 500 // remembered for one document
const INVITE = 'invite:'

export interface Member {
  id: string // or "invite:<email or username>" until that person opens the document
  name: string
  email: string | null // proven by Google
  username: string | null
  guest: boolean
  role: GivenRole | null // given by the owner
  trusted: boolean // could edit at some time, so changes made since are worth showing to the owner
}

export class Members {
  private readonly all = new Map<string, Member>()
  private readonly sql: Sql

  constructor(sql: Sql) {
    this.sql = sql
    sql.exec('CREATE TABLE IF NOT EXISTS members(id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT, username TEXT, guest INTEGER NOT NULL, role TEXT, trusted INTEGER NOT NULL)')
    for (const row of sql.exec('SELECT * FROM members ORDER BY rowid').toArray()) {
      const member = { ...row, guest: !!row.guest, trusted: !!row.trusted } as unknown as Member
      this.all.set(member.id, member)
    }
  }

  get = (id: string): Member | undefined => this.all.get(id)
  list = (): Member[] => [...this.all.values()]
  isInvitation = (member: Member): boolean => member.id.startsWith(INVITE)
  /** The invitation this person would take up by arriving. */
  invitationFor = (user: User): Member | undefined => handlesOf(user).flatMap((handle) => this.all.get(INVITE + handle) ?? [])[0]

  /**
   * Remembers someone who opened the document, with whatever was promised to them: by an invitation, or to the
   * guest they were in this browser before. Signing in must not lose what that guest had, nor lift a block.
   */
  arrive(user: User): Member | undefined {
    const known = this.all.get(user.id)
    const invitations = handlesOf(user).flatMap((handle) => this.all.get(INVITE + handle) ?? []) // a Google address and a username can both have one
    const before = user.was ? this.all.get(user.was) : undefined
    for (const old of [...invitations, before]) if (old) this.forget(old.id)
    if (!known && !this.makeRoom()) return undefined
    const next: Member = {
      id: user.id,
      name: user.name,
      email: user.email,
      username: user.username ?? null,
      guest: user.guest,
      role: invitations[0]?.role ?? known?.role ?? before?.role ?? null,
      trusted: !!(known?.trusted || before?.trusted),
    }
    if (JSON.stringify(known) !== JSON.stringify(next)) this.save(next)
    return next
  }

  /** Gives a role by name. Null: back to what everyone else gets. */
  give(id: string, role: GivenRole | null): void {
    const member = this.all.get(id)
    if (!member) return
    if (!role && this.isInvitation(member)) this.forget(id)
    else this.save({ ...member, role })
  }

  /** Gives a role to an email address or a username, whether or not that person has been here. */
  invite(handle: string, role: GivenRole): void {
    const known = this.list().find((member) => !this.isInvitation(member) && handlesOf(member).includes(handle))
    if (known) return this.give(known.id, role)
    const id = INVITE + handle
    if (!this.all.has(id) && !this.makeRoom()) return
    const isEmail = handle.includes('@')
    this.save({ id, name: handle, email: isEmail ? handle : null, username: isEmail ? null : handle, guest: false, role, trusted: false })
  }

  trust(id: string): void {
    const member = this.all.get(id)
    if (member && !member.trusted) this.save({ ...member, trusted: true })
  }

  /** The list has an end. Whoever only looked in makes room first; everybody who matters has a role or was trusted. */
  private makeRoom(): boolean {
    if (this.all.size < MOST_PEOPLE) return true
    const passing = this.list().find(({ role, trusted }) => !role && !trusted)
    if (passing) this.forget(passing.id)
    return !!passing
  }
  private save(member: Member): void {
    const { id, name, email, username, guest, role, trusted } = member
    this.sql.exec(
      'INSERT INTO members(id, name, email, username, guest, role, trusted) VALUES(?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, email = excluded.email, username = excluded.username, guest = excluded.guest, role = excluded.role, trusted = excluded.trusted',
      id, name, email, username, Number(guest), role, Number(trusted),
    )
    this.all.set(id, member)
  }
  private forget(id: string): void {
    this.sql.exec('DELETE FROM members WHERE id = ?', id)
    this.all.delete(id)
  }
}
