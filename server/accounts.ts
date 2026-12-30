// Everyone who uses the site: people who signed in with Google or a password, and guests who only gave a name.
// One Durable Object holds them all. A browser proves who it is with a random token in a cookie.
import { DurableObject } from 'cloudflare:workers'
import type { User } from '../core/roles.ts'
import type { Env } from './worker.ts'

const DAY = 24 * 60 * 60 * 1000
export const SESSION_DAYS = 180

const MOST_TRIES = 5 // wrong passwords in a row from one address before it must wait
const MOST_TRIES_OF_ALL = 50 // and from all addresses together, before everyone must
const LOCKED_FOR = 15 * 60 * 1000
// New accounts and guests from one address in an hour. Far above ten people sharing one Wi-Fi.
const MOST_NEW = 60
const HOUR = 60 * 60 * 1000
const ITERATIONS = 100_000 // the most that Workers allow for PBKDF2

type UserRow = { id: string; name: string; email: string | null; member: number; username?: string | null }
type PasswordRow = { user_id: string; salt: string; hash: string; tries: number; locked: number }
type SessionRow = UserRow & { expires: number; was: string | null }

export class Accounts extends DurableObject<Env> {
  private readonly sql: SqlStorage

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    // Google's `sub` never changes, but an email address can, so people are found by `sub`.
    this.sql.exec('CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, google_sub TEXT UNIQUE, name TEXT NOT NULL, email TEXT)')
    this.sql.exec('CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, was TEXT, expires INTEGER NOT NULL)')
    this.sql.exec('CREATE TABLE IF NOT EXISTS passwords(username TEXT PRIMARY KEY, user_id TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, locked INTEGER NOT NULL DEFAULT 0)')
    // Wrong passwords from one address for one username. Only a hash of the address is kept.
    this.sql.exec('CREATE TABLE IF NOT EXISTS tries(username TEXT NOT NULL, address TEXT NOT NULL, count INTEGER NOT NULL, locked INTEGER NOT NULL, seen INTEGER NOT NULL, PRIMARY KEY(username, address))')
    this.sql.exec('CREATE TABLE IF NOT EXISTS made(address TEXT NOT NULL, at INTEGER NOT NULL)')
    this.sql.exec('CREATE INDEX IF NOT EXISTS made_by ON made(address, at)')
  }

  /** Whose token this is, or null. Using the site keeps a session alive. */
  async who(token: string): Promise<User | null> {
    const hash = await hashOf(token)
    const [found] = this.sql
      .exec<SessionRow>(`SELECT u.id, u.name, u.email, ${MEMBER} AS member, (SELECT username FROM passwords p WHERE p.user_id = u.id) AS username, s.expires, s.was FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.hash = ? AND s.expires > ?`, hash, Date.now())
      .toArray()
    if (!found) return null
    if (found.expires < Date.now() + (SESSION_DAYS / 2) * DAY) this.sql.exec('UPDATE sessions SET expires = ? WHERE hash = ?', Date.now() + SESSION_DAYS * DAY, hash)
    return userOf(found)
  }

  /** Makes a new guest and returns their token. Null if this address has made too many. */
  async addGuest(name: string, address: string): Promise<{ token: string; user: User } | null> {
    if (!this.mayMake(await hashOf(address))) return null
    const row: UserRow = { id: crypto.randomUUID(), name, email: null, member: 0 }
    this.sql.exec('INSERT INTO users(id, name) VALUES(?, ?)', row.id, name)
    return { token: await this.startSession(row.id, null), user: userOf(row) }
  }

  /** Signs in someone Google vouches for. `oldToken` says which guest they were in this browser until now. */
  async signIn(person: { sub: string; name: string; email: string }, oldToken: string | null): Promise<string> {
    const { id } = this.sql
      .exec<{ id: string }>(
        'INSERT INTO users(id, google_sub, name, email) VALUES(?, ?, ?, ?) ON CONFLICT(google_sub) DO UPDATE SET email = excluded.email RETURNING id',
        crypto.randomUUID(), person.sub, person.name, person.email,
      )
      .one()
    return this.enter(id, oldToken)
  }

  /** A new person with a password. */
  async signUp(username: string, password: string, address: string, oldToken: string | null): Promise<{ token: string } | 'taken' | 'many'> {
    const from = await hashOf(address)
    const salt = randomToken()
    const hash = await hashPassword(password, salt)
    // Looked at after hashing: someone else may have taken the name meanwhile.
    if (this.sql.exec('SELECT 1 FROM passwords WHERE username = ?', username).toArray().length) return 'taken'
    if (!this.mayMake(from)) return 'many'
    const id = crypto.randomUUID()
    this.sql.exec('INSERT INTO users(id, name) VALUES(?, ?)', id, username)
    this.sql.exec('INSERT INTO passwords(username, user_id, salt, hash) VALUES(?, ?, ?, ?)', username, id, salt, hash)
    return { token: await this.enter(id, oldToken) }
  }

  hasUsername(username: string): boolean {
    return this.sql.exec('SELECT 1 FROM passwords WHERE username = ?', username).toArray().length > 0
  }

  async signInWithPassword(username: string, password: string, address: string, oldToken: string | null): Promise<{ token: string } | 'wrong' | 'locked'> {
    const from = await hashOf(address) // before reading the counts: nothing may come between reading and writing them
    const [found] = this.sql.exec<PasswordRow>('SELECT user_id, salt, hash, tries, locked FROM passwords WHERE username = ?', username).toArray()
    if (!found) {
      await hashPassword(password, 'nobody') // takes as long as a wrong password
      return 'wrong'
    }
    const [own = { count: 0, locked: 0 }] = this.sql.exec<{ count: number; locked: number }>('SELECT count, locked FROM tries WHERE username = ? AND address = ?', username, from).toArray()
    // Checked first, so that an address that has to wait adds nothing to the count of all.
    if (own.locked > Date.now() || found.locked > Date.now()) return 'locked'
    // Counted before the slow check, so that many guesses at once cannot all get through.
    const lastOfOwn = own.count + 1 >= MOST_TRIES
    this.sql.exec('INSERT OR REPLACE INTO tries(username, address, count, locked, seen) VALUES(?, ?, ?, ?, ?)', username, from, lastOfOwn ? 0 : own.count + 1, lastOfOwn ? Date.now() + LOCKED_FOR : 0, Date.now())
    const last = found.tries + 1 >= MOST_TRIES_OF_ALL
    this.sql.exec('UPDATE passwords SET tries = ?, locked = ? WHERE username = ?', last ? 0 : found.tries + 1, last ? Date.now() + LOCKED_FOR : 0, username)
    if ((await hashPassword(password, found.salt)) !== found.hash) return 'wrong'
    this.sql.exec('UPDATE passwords SET tries = 0, locked = 0 WHERE username = ?', username)
    this.sql.exec('DELETE FROM tries WHERE username = ? AND address = ?', username, from)
    return { token: await this.enter(found.user_id, oldToken) }
  }

  async signOut(token: string): Promise<void> {
    this.sql.exec('DELETE FROM sessions WHERE hash = ?', await hashOf(token))
  }

  async rename(token: string, name: string): Promise<User | null> {
    const user = await this.who(token)
    if (!user) return null
    this.sql.exec('UPDATE users SET name = ? WHERE id = ?', name, user.id)
    return { ...user, name }
  }

  /** Forgets old sessions, and guests who no longer have one: nobody can be them again. */
  override async alarm(): Promise<void> {
    this.sql.exec('DELETE FROM sessions WHERE expires <= ?', Date.now())
    this.sql.exec('DELETE FROM tries WHERE seen <= ?', Date.now() - DAY)
    this.sql.exec('DELETE FROM made WHERE at <= ?', Date.now() - HOUR)
    this.sql.exec('DELETE FROM users WHERE google_sub IS NULL AND id NOT IN (SELECT user_id FROM passwords) AND id NOT IN (SELECT user_id FROM sessions)')
  }

  /** Counts one more account or guest for this address, unless it has had its share. */
  private mayMake(address: string): boolean {
    const { n } = this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM made WHERE address = ? AND at > ?', address, Date.now() - HOUR).one()
    if (n >= MOST_NEW) return false
    this.sql.exec('INSERT INTO made(address, at) VALUES(?, ?)', address, Date.now())
    return true
  }

  /** Signs someone in, in place of whoever this browser was. */
  private async enter(user: string, oldToken: string | null): Promise<string> {
    const before = oldToken ? await this.who(oldToken) : null
    if (oldToken) await this.signOut(oldToken)
    return this.startSession(user, before?.guest ? before.id : null)
  }

  /** Only a hash is stored, so a copy of this database would not let anyone sign in. */
  private async startSession(user: string, was: string | null): Promise<string> {
    const token = randomToken()
    this.sql.exec('INSERT INTO sessions(hash, user_id, was, expires) VALUES(?, ?, ?, ?)', await hashOf(token), user, was, Date.now() + SESSION_DAYS * DAY)
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + 7 * DAY)
    return token
  }
}

/** Signed up in some way, as a guest has not. `u` is the users table. */
const MEMBER = '(u.google_sub IS NOT NULL OR u.id IN (SELECT user_id FROM passwords))'

const userOf = ({ id, name, email, member, username, was }: UserRow & { was?: string | null }): User => ({
  id,
  name,
  email,
  guest: !member,
  ...(username ? { username } : {}),
  ...(was ? { was } : {}),
})

export const toBase64Url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
export const randomToken = (): string => toBase64Url(crypto.getRandomValues(new Uint8Array(32)))
export const sha256 = async (text: string): Promise<Uint8Array> => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
/** Slow on purpose, so that guessing from a copy of the database takes long. */
async function hashPassword(password: string, salt: string): Promise<string> {
  const encode = (text: string) => new TextEncoder().encode(text)
  const key = await crypto.subtle.importKey('raw', encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: encode(salt), iterations: ITERATIONS }, key, 256)
  return toBase64Url(new Uint8Array(bits))
}
const hashOf = async (token: string): Promise<string> => toBase64Url(await sha256(token))
