// Who everyone is: accounts, guests, and the sessions that prove it. Every rule about them is here, away from
// Cloudflare and from HTTP, so that it can be tested alone. `identity.ts` runs it, `routes.ts` puts it on the web.
import { createHash, randomBytes } from 'node:crypto'
import { IDLE_DAYS, type AccountInfo, type Alerts, type EventInfo, type JoinInfo, type OwnDocument, type Problem, type SecurityEvent, type SessionInfo, type SharedDocument } from '../../core/account-messages.ts'
import { USERNAME, type User, type GivenRole } from '../../core/roles.ts'
import { hashCode, newCodes, readCode } from './codes.ts'
import { KEEP } from '../access/lifetime.ts'
import type { Sql } from '../sql.ts'
import { LIMITS, Limits, type Limit } from './limits.ts'
import { checkPassword, COST, hashPassword, whyNot, type Cost } from './passwords.ts'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
export const SESSION_DAYS = 180
/** How long a visit to Google counts as proof, and how long someone may think about joining two accounts. */
const PROOF = 10 * MINUTE
const MOST_VISITS = 200 // documents remembered for one session
const MOST_EVENTS = 50 // lines of one account's activity
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Where a request comes from. */
/** A session lasts until it was not used for as long as its account chose. Takes the time now, then a day. */
const ALIVE = `used > ? - ? * COALESCE((SELECT days FROM idle WHERE idle.person = sessions.person), ${SESSION_DAYS})`

export interface IndexEntry {
  who: string // an account, or an address invited before it had one
  owns: boolean
  role: GivenRole | null
}
export interface Browser {
  network: string // see networkOf
  device: string // to show in the list of devices
  token: string | null // who this browser was until now
}
export interface GooglePerson {
  sub: string // never changes, unlike the address
  name: string
  email: string // Google has checked it
}

type PersonRow = {
  id: string
  name: string
  guest: number
  username: string | null
  password: string | null
  email: string | null // typed by them. It may belong to someone else, so nobody but them ever sees it.
  google_sub: string | null
  google_email: string | null
}
type SessionRow = { hash: string; id: string; person: string; was: string | null; device: string; made: number; used: number; google_at: number | null }
type JoinRow = { person: string; sub: string; name: string; email: string }

export class AccountStore {
  private readonly sql: Sql
  private readonly now: () => number
  private readonly limits: Limits
  private readonly cost: Cost
  /** Told when a session is over, with the documents it had open. */
  private readonly onEnd: (session: string, documents: string[]) => void

  constructor(sql: Sql, onEnd: (session: string, documents: string[]) => void, now: () => number = Date.now, cost = COST) {
    this.sql = sql
    this.now = now
    this.onEnd = onEnd
    this.cost = cost
    this.limits = new Limits(sql, now)
    sql.exec(`CREATE TABLE IF NOT EXISTS people(
      id TEXT PRIMARY KEY, name TEXT NOT NULL, guest INTEGER NOT NULL, username TEXT UNIQUE, password TEXT,
      email TEXT UNIQUE, google_sub TEXT UNIQUE, google_email TEXT UNIQUE)`)
    sql.exec('CREATE TABLE IF NOT EXISTS inks(person TEXT PRIMARY KEY, ink INTEGER NOT NULL)')
    sql.exec('CREATE TABLE IF NOT EXISTS events(person TEXT NOT NULL, at INTEGER NOT NULL, what TEXT NOT NULL, device TEXT NOT NULL)')
    sql.exec('CREATE TABLE IF NOT EXISTS idle(person TEXT PRIMARY KEY, days INTEGER NOT NULL)')
    sql.exec('CREATE TABLE IF NOT EXISTS leaving(person TEXT PRIMARY KEY, at INTEGER NOT NULL)')
    sql.exec('CREATE TABLE IF NOT EXISTS seen(session TEXT PRIMARY KEY, at INTEGER NOT NULL)')
    // What each document's room last said about who owns it and who was invited. `who` is an account, or an invited address.
    sql.exec('CREATE TABLE IF NOT EXISTS documents(document TEXT NOT NULL, who TEXT NOT NULL, owns INTEGER NOT NULL, role TEXT, title TEXT NOT NULL, owner TEXT NOT NULL, PRIMARY KEY(document, who))')
    // Which shares somebody has dismissed. What was shared before this list existed counts as seen.
    const isNew = !sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'notices'").toArray().length
    sql.exec('CREATE TABLE IF NOT EXISTS notices(who TEXT NOT NULL, document TEXT NOT NULL, PRIMARY KEY(who, document))')
    if (isNew) sql.exec('INSERT OR IGNORE INTO notices(who, document) SELECT who, document FROM documents WHERE owns = 0')
    // Usernames given up. Nobody else may take one, or they would get the invitations still waiting under it.
    sql.exec('CREATE TABLE IF NOT EXISTS old_names(username TEXT PRIMARY KEY, person TEXT NOT NULL)')
    sql.exec(`CREATE TABLE IF NOT EXISTS sessions(
      hash TEXT PRIMARY KEY, id TEXT UNIQUE NOT NULL, person TEXT NOT NULL, was TEXT, device TEXT NOT NULL,
      made INTEGER NOT NULL, used INTEGER NOT NULL, google_at INTEGER)`)
    sql.exec('CREATE INDEX IF NOT EXISTS sessions_of ON sessions(person)')
    sql.exec('CREATE TABLE IF NOT EXISTS visits(session TEXT NOT NULL, document TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(session, document))')
    sql.exec('CREATE TABLE IF NOT EXISTS codes(person TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY(person, hash))')
    sql.exec('CREATE TABLE IF NOT EXISTS joins(hash TEXT PRIMARY KEY, person TEXT NOT NULL, sub TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, until INTEGER NOT NULL)')
    sql.exec('CREATE TABLE IF NOT EXISTS tickets(hash TEXT PRIMARY KEY, person TEXT NOT NULL, until INTEGER NOT NULL)')
  }

  /* Sessions */

  /** Whose token this is. Using the site keeps a session alive. */
  who(token: string): { user: User; session: string } | null {
    const session = this.sessionOf(token)
    const person = session && this.person(session.person)
    if (!person) return null
    if (session.used < this.now() - DAY) this.sql.exec('UPDATE sessions SET used = ? WHERE hash = ?', this.now(), session.hash)
    const ink = this.inkOf(person.id)
    return { user: { ...userOf(person, session.was), ...(ink !== null && { ink }) }, session: session.id }
  }

  /** Remembers that a session opened a document, so that it can be closed when the session ends. */
  visited(session: string, document: string): void {
    this.sql.exec('INSERT OR REPLACE INTO visits(session, document, at) VALUES(?, ?, ?)', session, document, this.now())
    this.sql.exec('DELETE FROM visits WHERE session = ? AND document NOT IN (SELECT document FROM visits WHERE session = ? ORDER BY at DESC LIMIT ?)', session, session, MOST_VISITS)
  }

  signOut(token: string): void {
    const session = this.sessionOf(token)
    if (session) this.end([session])
  }

  /** Ends one session of the person who asks. */
  endSession(token: string, id: string): void {
    const own = this.sessionOf(token)
    if (own) this.end(this.sessionsOf(own.person).filter((session) => session.id === id))
  }

  /** Ends every session of the person who asks, except the one they use. */
  endOthers(token: string): void {
    const own = this.sessionOf(token)
    if (own) this.end(this.sessionsOf(own.person).filter(({ id }) => id !== own.id))
  }

  /** Signs someone in, in place of whoever this browser was. A guest who signs in keeps what they were given as a guest. */
  private enter(person: string, { token: old, device }: Browser, byGoogle = false): { token: string } {
    const before = old ? this.who(old) : null
    if (old) this.signOut(old)
    const token = randomToken()
    this.sql.exec(
      'INSERT INTO sessions(hash, id, person, was, device, made, used, google_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
      hashOf(token), randomToken(), person, before?.user.guest ? before.user.id : null, device, this.now(), this.now(), byGoogle ? this.now() : null,
    )
    if (!this.person(person)?.guest) this.log(person, 'signed-in', device)
    return { token }
  }

  private end(sessions: readonly SessionRow[]): void {
    for (const { hash, id } of sessions) {
      const documents = this.sql.exec('SELECT document FROM visits WHERE session = ? ORDER BY document', id).toArray().map((row) => row.document as string)
      this.sql.exec('DELETE FROM sessions WHERE hash = ?', hash)
      this.sql.exec('DELETE FROM visits WHERE session = ?', id)
      this.sql.exec('DELETE FROM seen WHERE session = ?', id)
      this.onEnd(id, documents)
    }
  }

  private sessionOf(token: string): SessionRow | null {
    return (this.sql.exec(`SELECT * FROM sessions WHERE hash = ? AND ${ALIVE}`, hashOf(token), this.now(), DAY).toArray()[0] as SessionRow | undefined) ?? null
  }
  private sessionsOf(person: string): SessionRow[] {
    return this.sql.exec('SELECT * FROM sessions WHERE person = ? ORDER BY made DESC, rowid DESC', person).toArray() as SessionRow[]
  }

  /* Coming in */

  addGuest(name: string, browser: Browser): { token: string } | 'many' {
    if (!this.mayMake(browser)) return 'many'
    return this.enter(this.add({ name, guest: 1 }), browser)
  }

  /** A new account with a password. The codes are shown once, now. */
  async signUp(fields: { username: string; password: string; email: string | null }, browser: Browser): Promise<{ token: string; codes: string[] } | Problem> {
    const name = fields.username.trim()
    const username = name.toLowerCase()
    const email = fields.email?.trim().toLowerCase() || null
    const problem = () => (!USERNAME.test(username) ? 'username' : this.nameTaken(username) ? 'taken' : this.emailProblem(email, null)) ?? whyNot(fields.password, [username, email ?? ''])
    const before = problem()
    if (before) return before
    if (!this.mayMake(browser)) return 'many'
    const password = await hashPassword(fields.password, this.cost)
    const after = problem() // someone else may have taken the name while the password was hashed
    if (after) return after
    const id = this.add({ name, guest: 0, username, password, email })
    return { ...this.enter(id, browser), codes: this.makeCodes(id) }
  }

  /** With a username or an email address. The answer is the same for a wrong password and for an account that does not exist. */
  async signIn(login: string, password: string, browser: Browser): Promise<{ token: string } | 'wrong' | 'locked'> {
    const person = this.byLogin(login)
    const result = await this.checkLimited(person, login, password, browser)
    return result === 'done' ? this.enter(person!.id, browser) : result
  }

  /** Someone Google vouches for. If only an unproven address says who they are, they are asked first. `made`: a new account. */
  google(person: GooglePerson, browser: Browser): { token: string; made?: true } | { join: string } | 'many' {
    const known = this.find('google_sub = ?', person.sub)
    if (known) {
      this.proveEmail(known.id, person)
      return this.enter(known.id, browser, true)
    }
    const same = this.find('email = ?', person.email)
    if (same) {
      const join = randomToken()
      this.sql.exec('INSERT INTO joins(hash, person, sub, name, email, until) VALUES(?, ?, ?, ?, ?, ?)', hashOf(join), same.id, person.sub, person.name, person.email, this.now() + PROOF)
      return { join }
    }
    if (!this.mayMake(browser)) return 'many'
    return { ...this.enterWithGoogle(person, browser), made: true }
  }

  joinInfo(join: string): JoinInfo | null {
    const waiting = this.joinOf(join)
    const person = waiting && this.person(waiting.person)
    return person?.username ? { username: person.username, email: waiting!.email } : null
  }

  /** "That account is mine": its password proves it, and from now on Google signs in to it too. */
  async join(join: string, password: string, browser: Browser): Promise<{ token: string } | Problem> {
    const before = this.joinOf(join)
    if (!before) return 'signed-out'
    const person = this.person(before.person)
    const result = await this.checkLimited(person, before.email, password, browser)
    if (result !== 'done') return result
    const waiting = this.takeJoin(join)
    if (!waiting) return 'signed-out'
    if (person!.google_sub || this.find('google_sub = ?', waiting.sub)) return 'google-taken'
    this.proveEmail(person!.id, waiting)
    return this.enter(person!.id, browser, true)
  }

  /** "Not mine": they get an account of their own, and the other one loses an address that was never its own. */
  keepApart(join: string, browser: Browser): { token: string } | Problem {
    const waiting = this.takeJoin(join)
    if (!waiting) return 'signed-out'
    if (this.find('google_sub = ?', waiting.sub)) return 'google-taken'
    return this.mayMake(browser) ? this.enterWithGoogle(waiting, browser) : 'many'
  }

  /** Swaps a recovery code for a new password. Whoever else was signed in no longer is. */
  async recover(login: string, code: string, password: string, browser: Browser): Promise<'done' | Problem> {
    const weak = whyNot(password, [login])
    if (weak) return weak
    const person = this.byLogin(login)
    const keys = this.keysFor(person, `code:${login}`, browser)
    if (!this.limits.take(keys)) return 'locked'
    const typed = readCode(code)
    const hash = person && typed ? hashCode(person.id, typed) : null
    if (!hash || !this.sql.exec('SELECT 1 FROM codes WHERE person = ? AND hash = ?', person!.id, hash).toArray().length) return 'wrong'
    // The account's own details only now: before the code, the answer would tell a stranger something about them.
    const personal = whyNot(password, [person!.username ?? '', person!.email ?? '', person!.google_email ?? ''])
    if (personal) {
      this.allowAgain(keys) // the code was right
      return personal
    }
    const stored = await hashPassword(password, this.cost)
    // Deleting is the check that counts: two requests at once cannot both delete it.
    if (!this.sql.exec('DELETE FROM codes WHERE person = ? AND hash = ? RETURNING hash', person!.id, hash).toArray().length) return 'wrong'
    this.sql.exec('UPDATE people SET password = ? WHERE id = ?', stored, person!.id)
    this.end(this.sessionsOf(person!.id))
    this.log(person!.id, 'recovered', browser.device)
    this.allowAgain(keys)
    return 'done'
  }

  inviteLookup(asker: string, handle: string): { account: string | null } | 'many' {
    if (!this.limits.take([[`invite by ${asker}`, LIMITS.invite]])) return 'many'
    return { account: this.accountFor(handle) }
  }

  /**
   * The account an owner means by a username, or by an address that Google proved. An invitation is tied to it from
   * then on, so that a username changed later does not leave the invitation behind.
   */
  accountFor(handle: string): string | null {
    const typed = handle.trim().toLowerCase()
    const person = typed.includes('@') ? this.find('google_email = ?', typed) : this.byUsername(typed)
    return person && !person.guest ? person.id : null
  }

  /* Changing an account. `current` is the password it has now. */

  infoOf(token: string): AccountInfo | null {
    const own = this.memberOf(token)
    if (!own) return null
    const { person, session } = own
    const [{ n }] = this.sql.exec('SELECT COUNT(*) AS n FROM codes WHERE person = ?', person.id).toArray() as [{ n: number }]
    const sessions = this.sessionsOf(person.id).map(({ id, device, made, used }): SessionInfo => ({ id, device, made, used, current: id === session.id }))
    return { name: person.name, username: person.username, password: !!person.password, email: person.email, google: person.google_email, codes: n, sessions, ink: this.inkOf(person.id), owned: this.ownedBy(person.id), shared: this.sharedWith(person), idleDays: this.idleOf(person.id), leaving: this.leavingAt(person.id), events: this.eventsOf(person.id) }
  }

  /** Null: back to the colour that follows from the name. */
  setInk(token: string, ink: number | null): 'done' | Problem {
    const own = this.memberOf(token)
    if (!own) return 'signed-out'
    if (ink === null) this.sql.exec('DELETE FROM inks WHERE person = ?', own.person.id)
    else if (Number.isInteger(ink) && ink >= 0 && ink <= 9) this.sql.exec('INSERT OR REPLACE INTO inks(person, ink) VALUES(?, ?)', own.person.id, ink)
    else return 'bad'
    return 'done'
  }

  /* What the rooms say about documents */

  indexDocument(document: string, title: string, owner: string, people: readonly IndexEntry[]): void {
    this.sql.exec('DELETE FROM documents WHERE document = ?', document)
    for (const { who, owns, role } of people) {
      this.sql.exec('INSERT OR REPLACE INTO documents(document, who, owns, role, title, owner) VALUES(?, ?, ?, ?, ?, ?)', document, who, Number(owns), role, title, owner)
    }
  }

  ownedBy(person: string): OwnDocument[] {
    return this.sql.exec('SELECT document, title FROM documents WHERE who = ? AND owns = 1 ORDER BY title, document', person).toArray() as unknown as OwnDocument[]
  }

  private sharedWith({ id, google_email }: PersonRow): SharedDocument[] {
    const rows = this.sql.exec('SELECT document, title, role, owner FROM documents WHERE owns = 0 AND (who = ? OR who = ?) ORDER BY title, document', id, google_email ?? '').toArray() as unknown as SharedDocument[]
    return [...new Map(rows.map((row) => [row.document, row])).values()] // an account and its address can both be listed
  }

  /* Deleting an account */

  /** Who may delete their account now: they typed their username, or name, and showed that it is really them. */
  async mayDelete(token: string, confirm: string, current: string | null, browser: Browser): Promise<{ person: string } | Problem> {
    const own = this.memberOf(token)
    if (!own) return 'signed-out'
    if (confirm.trim().toLowerCase() !== (own.person.username ?? own.person.name).toLowerCase()) return 'bad'
    const proof = await this.proves(token, current, browser)
    return proof === 'done' ? { person: own.person.id } : proof
  }

  /** The account goes in 30 days, unless they change their mind. Their other devices are signed out now. */
  scheduleDeletion(token: string): void {
    const own = this.memberOf(token)
    if (!own) return
    this.sql.exec('INSERT OR IGNORE INTO leaving(person, at) VALUES(?, ?)', own.person.id, this.now() + KEEP)
    this.log(own.person.id, 'leaving', own.session.device)
    this.endOthers(token)
  }

  keepAccount(token: string): 'done' | Problem {
    const own = this.memberOf(token)
    if (!own) return 'signed-out'
    if (this.sql.exec('DELETE FROM leaving WHERE person = ? RETURNING person', own.person.id).toArray().length) this.log(own.person.id, 'kept', own.session.device)
    return 'done'
  }

  /** Accounts whose time is up. */
  dueDeletions(): string[] {
    return this.sql.exec('SELECT person FROM leaving WHERE at <= ?', this.now()).toArray().map((row) => row.person as string)
  }

  /* Looking after an account */

  alertsFor(token: string): Alerts {
    const own = this.memberOf(token)
    if (!own) return { signIn: null, leaving: null, shared: [] }
    const { person, session } = own
    const seen = (this.sql.exec('SELECT at FROM seen WHERE session = ?', session.id).toArray()[0]?.at as number | undefined) ?? 0
    const other = this.sessionsOf(person.id).find(({ id, made }) => id !== session.id && made > Math.max(session.made, seen))
    return { signIn: other ? { id: other.id, device: other.device, at: other.made } : null, leaving: this.leavingAt(person.id), shared: this.newShares(person) }
  }

  /** Not dismissed, and not opened on any of their devices. An invitation may be listed under their Google address. */
  private newShares({ id, google_email }: PersonRow): Alerts['shared'] {
    const rows = this.sql.exec(
      `SELECT document, title, owner FROM documents d WHERE owns = 0 AND (who = ? OR who = ?)
       AND NOT EXISTS (SELECT 1 FROM notices n WHERE n.document = d.document AND (n.who = ? OR n.who = ?))
       AND NOT EXISTS (SELECT 1 FROM visits v JOIN sessions s ON s.id = v.session WHERE v.document = d.document AND s.person = ?)`,
      id, google_email ?? '', id, google_email ?? '', id,
    ).toArray() as unknown as Alerts['shared']
    return [...new Map(rows.map((row) => [row.document, row])).values()].slice(0, 10)
  }

  sawShare(token: string, document: string): void {
    const own = this.memberOf(token)
    if (own) this.sql.exec('INSERT OR IGNORE INTO notices(who, document) VALUES(?, ?)', own.person.id, document)
  }

  /** "That was me." */
  sawSignIns(token: string): void {
    const own = this.memberOf(token)
    if (own) this.sql.exec('INSERT OR REPLACE INTO seen(session, at) VALUES(?, ?)', own.session.id, this.now())
  }

  setIdle(token: string, days: number): 'done' | Problem {
    const own = this.memberOf(token)
    if (!own) return 'signed-out'
    if (!(IDLE_DAYS as readonly number[]).includes(days)) return 'bad'
    this.sql.exec('INSERT OR REPLACE INTO idle(person, days) VALUES(?, ?)', own.person.id, days)
    this.end(this.sql.exec(`SELECT * FROM sessions WHERE person = ? AND NOT (${ALIVE})`, own.person.id, this.now(), DAY).toArray() as SessionRow[])
    return 'done'
  }

  /** Removes the account and signs it out everywhere. Its usernames stay reserved. */
  remove(id: string): void {
    const person = this.person(id)
    if (!person) return
    if (person.username) this.sql.exec('INSERT OR IGNORE INTO old_names(username, person) VALUES(?, ?)', person.username, id)
    this.end(this.sessionsOf(id))
    for (const table of ['codes', 'joins', 'tickets', 'inks', 'events', 'idle', 'leaving']) this.sql.exec(`DELETE FROM ${table} WHERE person = ?`, id)
    this.sql.exec('DELETE FROM documents WHERE who = ?', id)
    this.sql.exec('DELETE FROM notices WHERE who = ?', id)
    this.sql.exec('DELETE FROM people WHERE id = ?', id)
  }

  rename(token: string, name: string): User | null {
    const known = this.who(token)
    if (!known) return null
    this.sql.exec('UPDATE people SET name = ? WHERE id = ?', name, known.user.id)
    return { ...known.user, name }
  }

  /** Whether they have shown that it is really them: a session alone could be a computer someone left open. */
  async proves(token: string, current: string | null, browser: Browser): Promise<'done' | Problem> {
    const own = this.memberOf(token)
    if (!own) return 'signed-out'
    if (current !== null && own.person.password) return this.checkLimited(own.person, '', current, browser)
    return own.session.google_at !== null && own.session.google_at > this.now() - PROOF ? 'done' : 'proof'
  }

  /** Chooses or changes the username. Once it signs in, together with a password, changing it needs proof. */
  async setUsername(token: string, typed: string, current: string | null, browser: Browser): Promise<'done' | Problem> {
    const own = this.memberOf(token)
    if (!own) return 'signed-out'
    const username = typed.trim().toLowerCase()
    if (!USERNAME.test(username)) return 'username'
    if (username === own.person.username) return 'done'
    if (this.nameTaken(username, own.person.id)) return 'taken'
    if (own.person.password) {
      const proof = await this.proves(token, current, browser)
      if (proof !== 'done') return proof
    }
    // Checked again after the password, which takes a while. The column is UNIQUE as well.
    if (this.nameTaken(username, own.person.id)) return 'taken'
    // Choosing the first one is not a change.
    if (own.person.username && !this.limits.take([[`rename by ${own.person.id}`, LIMITS.rename]])) return 'renamed'
    if (own.person.username) this.sql.exec('INSERT OR IGNORE INTO old_names(username, person) VALUES(?, ?)', own.person.username, own.person.id)
    this.sql.exec('UPDATE people SET username = ? WHERE id = ?', username, own.person.id)
    this.log(own.person.id, 'username', own.session.device)
    return 'done'
  }

  /** Whether the person who asks could take this username. */
  checkUsername(token: string, typed: string): { free: boolean } | Problem {
    const own = this.memberOf(token)
    if (!own) return 'signed-out'
    const username = typed.trim().toLowerCase()
    if (!USERNAME.test(username)) return 'username'
    if (!this.limits.take([[`check by ${own.person.id}`, LIMITS.nameCheck]])) return 'locked'
    return { free: !this.nameTaken(username, own.person.id) }
  }

  /** The first password also needs a username, and comes with recovery codes. */
  async setPassword(token: string, fields: { username?: string; password: string }, current: string | null, browser: Browser): Promise<'done' | { codes: string[] } | Problem> {
    const proof = await this.proves(token, current, browser)
    if (proof !== 'done') return proof
    const { person } = this.memberOf(token) ?? {}
    if (!person) return 'signed-out'
    const username = person.username ?? fields.username?.trim().toLowerCase() ?? ''
    const problem = () => (person.username ? null : !USERNAME.test(username) ? 'username' : this.nameTaken(username) ? 'taken' : null) ?? whyNot(fields.password, [username, person.email ?? '', person.google_email ?? ''])
    const before = problem()
    if (before) return before
    const password = await hashPassword(fields.password, this.cost)
    const after = problem()
    if (after) return after
    this.sql.exec('UPDATE people SET username = ?, password = ? WHERE id = ?', username, password, person.id)
    this.log(person.id, 'password', browser.device)
    this.endOthers(token)
    return person.password ? 'done' : { codes: this.makeCodes(person.id) }
  }

  async setEmail(token: string, typed: string | null, current: string | null, browser: Browser): Promise<'done' | Problem> {
    const proof = await this.proves(token, current, browser)
    if (proof !== 'done') return proof
    const own = this.memberOf(token)
    if (!own) return 'signed-out'
    const email = typed?.trim().toLowerCase() || null
    const problem = this.emailProblem(email, own.person.id)
    if (problem) return problem
    this.sql.exec('UPDATE people SET email = ? WHERE id = ?', email, own.person.id)
    this.log(own.person.id, 'email', own.session.device)
    return 'done'
  }

  async renewCodes(token: string, current: string | null, browser: Browser): Promise<{ codes: string[] } | Problem> {
    const proof = await this.proves(token, current, browser)
    if (proof !== 'done') return proof
    const own = this.memberOf(token)
    if (!own) return 'signed-out'
    if (!own.person.password) return 'bad'
    this.log(own.person.id, 'codes', own.session.device)
    return { codes: this.makeCodes(own.person.id) }
  }

  /** The first half of adding Google. The ticket is kept here, as a browser could make up that it had proven anything. */
  async allowLink(token: string, current: string | null, browser: Browser): Promise<{ ticket: string } | Problem> {
    const proof = await this.proves(token, current, browser)
    if (proof !== 'done') return proof
    const own = this.memberOf(token)
    if (!own) return 'signed-out'
    const ticket = randomToken()
    this.sql.exec('INSERT INTO tickets(hash, person, until) VALUES(?, ?, ?)', hashOf(ticket), own.person.id, this.now() + PROOF)
    return { ticket }
  }

  /** The second half, after they have been to Google. */
  linkGoogle(token: string, ticket: string, google: GooglePerson): 'done' | Problem {
    const own = this.memberOf(token)
    if (!own) return 'signed-out'
    if (!this.sql.exec('DELETE FROM tickets WHERE hash = ? AND person = ? AND until > ? RETURNING hash', hashOf(ticket), own.person.id, this.now()).toArray().length) return 'proof'
    const other = this.find('google_sub = ?', google.sub)
    if ((other && other.id !== own.person.id) || (own.person.google_sub && own.person.google_sub !== google.sub)) return 'google-taken'
    this.proveEmail(own.person.id, google)
    this.log(own.person.id, 'google-added', own.session.device)
    return 'done'
  }

  async unlinkGoogle(token: string, current: string | null, browser: Browser): Promise<'done' | Problem> {
    if (this.memberOf(token)?.person.password === null) return 'last-way'
    const proof = await this.proves(token, current, browser)
    if (proof !== 'done') return proof
    const own = this.memberOf(token)
    if (!own) return 'signed-out'
    this.sql.exec('UPDATE people SET google_sub = NULL, google_email = NULL WHERE id = ?', own.person.id)
    this.log(own.person.id, 'google-removed', own.session.device)
    return 'done'
  }

  /** Forgets what is over: sessions, counts, unanswered questions, and guests that nobody can be again. */
  clean(): void {
    this.end(this.sql.exec(`SELECT * FROM sessions WHERE NOT (${ALIVE})`, this.now(), DAY).toArray() as SessionRow[])
    this.sql.exec('DELETE FROM people WHERE guest = 1 AND id NOT IN (SELECT person FROM sessions)')
    for (const table of ['joins', 'tickets']) this.sql.exec(`DELETE FROM ${table} WHERE until <= ?`, this.now())
    this.limits.clean()
  }

  /* Helpers */

  /** Checks a password, and counts it if it is wrong. */
  private async checkLimited(person: PersonRow | null, login: string, password: string, browser: Browser): Promise<'done' | 'wrong' | 'locked'> {
    const keys = this.keysFor(person, login, browser)
    if (!this.limits.take(keys)) return 'locked'
    if (!(await checkPassword(password, person?.password ?? null, this.cost))) return 'wrong'
    this.allowAgain(keys)
    return 'done'
  }
  /** What a wrong try counts against. A name that does not exist is counted too, or the lock would tell which do. */
  private keysFor(person: PersonRow | null, login: string, { network }: Browser): [string, Limit][] {
    const who = person?.id ?? login.trim().toLowerCase().slice(0, 254)
    return [[`${who} from ${network}`, LIMITS.accountHere], [`${who} from anywhere`, LIMITS.account], [`anyone from ${network}`, LIMITS.network]]
  }
  private allowAgain([here, all, network]: [string, Limit][]): void {
    this.limits.forget(here![0])
    this.limits.forget(all![0])
    this.limits.giveBack(network![0])
  }
  private mayMake({ network }: Browser): boolean {
    return this.limits.take([[`new from ${network}`, LIMITS.newPeople]])
  }

  private add(fields: Partial<PersonRow> & { name: string; guest: number }): string {
    const id = crypto.randomUUID()
    this.sql.exec('INSERT INTO people(id, name, guest, username, password, email) VALUES(?, ?, ?, ?, ?, ?)', id, fields.name, fields.guest, fields.username ?? null, fields.password ?? null, fields.email ?? null)
    return id
  }
  private enterWithGoogle(person: GooglePerson, browser: Browser): { token: string } {
    const id = this.add({ name: person.name, guest: 0 })
    this.proveEmail(id, person)
    return this.enter(id, browser, true)
  }
  /** An address that Google checked belongs to this account, whoever else typed it. */
  private proveEmail(id: string, { sub, email }: GooglePerson): void {
    this.sql.exec('UPDATE people SET email = NULL WHERE email = ? AND id <> ?', email, id)
    this.sql.exec('UPDATE people SET google_email = NULL WHERE google_email = ? AND id <> ?', email, id)
    this.sql.exec('UPDATE people SET google_sub = ?, google_email = ? WHERE id = ?', sub, email, id)
  }
  private makeCodes(person: string): string[] {
    const codes = newCodes()
    this.sql.exec('DELETE FROM codes WHERE person = ?', person)
    for (const code of codes) this.sql.exec('INSERT INTO codes(person, hash) VALUES(?, ?)', person, hashCode(person, readCode(code)!))
    return codes
  }
  private emailProblem(email: string | null, own: string | null): Problem | null {
    if (email === null) return null
    if (email.length > 254 || !EMAIL.test(email)) return 'email'
    const other = this.find('email = ?', email) ?? this.find('google_email = ?', email)
    return other && other.id !== own ? 'email-taken' : null
  }

  private idleOf(person: string): number {
    return (this.sql.exec('SELECT days FROM idle WHERE person = ?', person).toArray()[0]?.days as number | undefined) ?? SESSION_DAYS
  }
  private leavingAt(person: string): number | null {
    return (this.sql.exec('SELECT at FROM leaving WHERE person = ?', person).toArray()[0]?.at as number | undefined) ?? null
  }
  private log(person: string, what: SecurityEvent, device: string): void {
    this.sql.exec('INSERT INTO events(person, at, what, device) VALUES(?, ?, ?, ?)', person, this.now(), what, device)
    this.sql.exec('DELETE FROM events WHERE person = ? AND rowid NOT IN (SELECT rowid FROM events WHERE person = ? ORDER BY rowid DESC LIMIT ?)', person, person, MOST_EVENTS)
  }
  private eventsOf(person: string): EventInfo[] {
    return this.sql.exec('SELECT what, device, at FROM events WHERE person = ? ORDER BY rowid DESC', person).toArray() as unknown as EventInfo[]
  }
  private inkOf(person: string): number | null {
    return (this.sql.exec('SELECT ink FROM inks WHERE person = ?', person).toArray()[0]?.ink as number | undefined) ?? null
  }
  private person = (id: string) => this.find('id = ?', id)
  private byUsername = (username: string) => this.find('username = ?', username)
  /** In use, or given up by somebody other than `person`. */
  private nameTaken(username: string, person = ''): boolean {
    return !!this.byUsername(username) || this.sql.exec('SELECT 1 FROM old_names WHERE username = ? AND person <> ?', username, person).toArray().length > 0
  }
  private byLogin(login: string): PersonRow | null {
    const typed = login.trim().toLowerCase()
    return typed.includes('@') ? (this.find('google_email = ?', typed) ?? this.find('email = ?', typed)) : this.byUsername(typed)
  }
  private find(where: string, value: string): PersonRow | null {
    return (this.sql.exec(`SELECT * FROM people WHERE ${where}`, value).toArray()[0] as PersonRow | undefined) ?? null
  }
  /** The account of a token, and its session. Null for a guest. */
  private memberOf(token: string): { person: PersonRow; session: SessionRow } | null {
    const session = this.sessionOf(token)
    const person = session && this.person(session.person)
    return person && !person.guest ? { person, session } : null
  }
  private joinOf(join: string): JoinRow | null {
    return (this.sql.exec('SELECT * FROM joins WHERE hash = ? AND until > ?', hashOf(join), this.now()).toArray()[0] as JoinRow | undefined) ?? null
  }
  private takeJoin(join: string): JoinRow | null {
    return (this.sql.exec('DELETE FROM joins WHERE hash = ? AND until > ? RETURNING *', hashOf(join), this.now()).toArray()[0] as JoinRow | undefined) ?? null
  }
}

const userOf = ({ id, name, google_email, guest, username }: PersonRow, was: string | null): User => ({
  id, name, email: google_email, guest: !!guest,
  ...(username && { username }),
  ...(was && { was }),
})

export const randomToken = (): string => randomBytes(32).toString('base64url')
/** Only this is stored, so a copy of the database would not let anyone in. A token is random, so a fast hash is enough. */
const hashOf = (token: string): string => createHash('sha256').update(token).digest('base64url')

const LONGEST_NAME = 40
/** A name on one line, or null if nothing is left of it. */
export const cleanName = (name: unknown): string | null =>
  typeof name === 'string' ? name.replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, LONGEST_NAME) || null : null
