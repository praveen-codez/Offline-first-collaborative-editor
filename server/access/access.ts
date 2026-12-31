// Who may do what in one document. It joins the rules, the people, the changes that were refused and the log of it
// all, and lives in the document's room. The room asks it before it does anything for anybody.
import { may, roleOf, type GivenRole, type Right, type Role, type User } from '../../core/roles.ts'
import type { Ask, PersonInfo, RoomState } from '../../core/room-messages.ts'
import type { LinkRight } from '../../core/links.ts'
import type { Sql } from '../sql.ts'
import { Activity } from './activity.ts'
import { Links } from './links.ts'
import { Members, type Member } from './members.ts'
import { startAgain } from './old-tables.ts'
import { Lifetime } from './lifetime.ts'
import { RefusedChanges } from './refused.ts'
import { RuleBook } from './rules.ts'

/** What each kind of share link gives, and the right that shows someone has it already. */
const BY_LINK: Record<LinkRight, { gave: GivenRole; right: Right }> = {
  view: { gave: 'viewer', right: 'read' },
  suggest: { gave: 'suggester', right: 'suggest' },
  edit: { gave: 'editor', right: 'write' },
}

export class DocumentAccess {
  readonly rules: RuleBook
  readonly members: Members
  readonly refused: RefusedChanges
  readonly lifetime: Lifetime
  readonly activity: Activity
  readonly links: Links

  constructor(sql: Sql) {
    this.rules = new RuleBook(sql)
    startAgain(sql, this.rules)
    this.members = new Members(sql)
    this.refused = new RefusedChanges(sql)
    this.lifetime = new Lifetime(sql)
    this.activity = new Activity(sql)
    this.links = new Links(sql)
  }

  roleOf(user: User | null): Role {
    if (this.lifetime.erased) return 'gone'
    const role = roleOf(user, (user && this.members.get(user.id)?.role) ?? null, this.rules.settings)
    // Deleted, it waits for its owner to bring it back, or for the day it is erased.
    return this.lifetime.deleted !== null && !may(role, 'manage') ? 'gone' : role
  }

  /** Someone opened the document. */
  arrive(user: User): void {
    const known = this.members.get(user.id) ?? (user.was && this.members.get(user.was))
    if (!known && this.roleOf(user) === 'guest-refused') return // or anyone could fill the list with guests
    this.enter(user)
  }

  private enter(user: User): void {
    const invited = !!this.members.invitationFor(user)
    if (!this.members.arrive(user)) return
    if (invited) this.activity.add(user.name, { did: 'joined', who: user.name }, Date.now())
    if (user.was) {
      this.refused.move(user.was, user.id)
      this.links.move(user.was, user.id)
    }
    this.trustWriters([user])
  }

  /**
   * Someone opened the document by a share link. It can raise what they may do, never lower it, and never lifts a
   * block. True if it gave them something.
   */
  join(user: User, code: string, now: number): boolean {
    const link = this.links.usable(code, now)
    if (!link || (user.guest && !link.guests) || !this.rules.settings.owned || this.lifetime.deleted !== null || this.lifetime.erased) return false
    this.enter(user) // also someone who would be turned away without the link
    const member = this.members.get(user.id)
    const { gave, right } = BY_LINK[link.access]
    if (!member || member.role === 'blocked' || may(this.roleOf(user), right)) return false
    this.members.give(user.id, gave)
    this.links.joined(code, { person: user.id, gave, before: member.role })
    this.trustWriters([user])
    this.activity.add(member.name, { did: 'joined-link', who: member.name, label: link.label }, now)
    return true
  }

  /** Turns a link off. With `remove`, those it let in get back what they had, unless the owner changed it since. */
  turnOff(code: string, remove: boolean): void {
    for (const { person, gave, before } of this.links.remove(code)) {
      if (remove && this.members.get(person)?.role === gave) this.give(person, before)
    }
  }

  /** After a rule changed: whoever may edit now will have changes worth keeping. */
  trustWriters(users: Iterable<User>): void {
    for (const user of users) if (may(this.roleOf(user), 'suggest')) this.members.trust(user.id)
  }

  /** Someone proves that they hold the owner key. A guest cannot: their browser is too easily lost. */
  async claim(user: User, docId: string, claim: Extract<Ask, { ask: 'claim' }>): Promise<boolean> {
    return !user.guest && !!this.members.get(user.id) && (await this.rules.claim(user.id, docId, claim))
  }

  give(id: string, role: GivenRole | null): void {
    if (!this.rules.settings.owners.includes(id)) this.members.give(id, role)
  }

  /** Makes a member with an account the only owner. Those before become co-owners. */
  transfer(id: string): boolean {
    const { owners } = this.rules.settings
    const next = this.members.get(id)
    if (!next || next.guest || this.members.isInvitation(next) || owners.includes(id)) return false
    this.rules.change({ owners: [id], keyRetired: true })
    for (const { code } of this.links.list()) this.links.remove(code) // the one before may still have them
    for (const before of owners) this.members.give(before, 'coowner')
    return true
  }

  /** The owner to show to others. */
  owner(): Member | undefined {
    return this.rules.settings.owners.flatMap((id) => this.members.get(id) ?? [])[0]
  }

  list(): PersonInfo[] {
    return this.members.list().map((member) => {
      const { id, name, email, username, guest, role } = member
      return { id, name, email, username, guest, role: roleOf({ id, name, email, guest }, role, this.rules.settings), given: !!role, invited: this.members.isInvitation(member) }
    })
  }
  waiting(): RoomState['proposals'] {
    return this.refused.waiting().map((one) => ({ ...one, name: this.members.get(one.id)?.name ?? 'Someone' }))
  }
}
