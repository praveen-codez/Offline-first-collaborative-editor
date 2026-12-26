// Everyone who uses the site: people who signed in with Google, and guests who only gave a name.
// One Durable Object holds them all. A browser proves who it is with a random token in a cookie.
import { DurableObject } from 'cloudflare:workers'
import type { User } from '../core/roles.ts'
import type { Env } from './worker.ts'

const DAY = 24 * 60 * 60 * 1000
export const SESSION_DAYS = 180

type UserRow = { id: string; name: string; email: string | null; google_sub: string | null }
type SessionRow = UserRow & { expires: number; was: string | null }

export class Accounts extends DurableObject<Env> {
  private readonly sql: SqlStorage

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    // Google's `sub` never changes, but an email address can, so people are found by `sub`.
    this.sql.exec('CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, google_sub TEXT UNIQUE, name TEXT NOT NULL, email TEXT)')
    this.sql.exec('CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, was TEXT, expires INTEGER NOT NULL)')
  }

  /** Whose token this is, or null. Using the site keeps a session alive. */
  async who(token: string): Promise<User | null> {
    const hash = await hashOf(token)
    const [found] = this.sql
      .exec<SessionRow>('SELECT u.id, u.name, u.email, u.google_sub, s.expires, s.was FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.hash = ? AND s.expires > ?', hash, Date.now())
      .toArray()
    if (!found) return null
    if (found.expires < Date.now() + (SESSION_DAYS / 2) * DAY) this.sql.exec('UPDATE sessions SET expires = ? WHERE hash = ?', Date.now() + SESSION_DAYS * DAY, hash)
    return userOf(found)
  }

  /** Makes a new guest and returns their token. */
  async addGuest(name: string): Promise<{ token: string; user: User }> {
    const row: UserRow = { id: crypto.randomUUID(), name, email: null, google_sub: null }
    this.sql.exec('INSERT INTO users(id, name) VALUES(?, ?)', row.id, name)
    return { token: await this.startSession(row.id, null), user: userOf(row) }
  }

  /** Signs in someone Google vouches for. `oldToken` says which guest they were in this browser until now. */
  async signIn(person: { sub: string; name: string; email: string }, oldToken: string | null): Promise<string> {
    const before = oldToken ? await this.who(oldToken) : null
    const { id } = this.sql
      .exec<{ id: string }>(
        'INSERT INTO users(id, google_sub, name, email) VALUES(?, ?, ?, ?) ON CONFLICT(google_sub) DO UPDATE SET email = excluded.email RETURNING id',
        crypto.randomUUID(), person.sub, person.name, person.email,
      )
      .one()
    if (oldToken) await this.signOut(oldToken)
    return this.startSession(id, before?.guest ? before.id : null)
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
    this.sql.exec('DELETE FROM users WHERE google_sub IS NULL AND id NOT IN (SELECT user_id FROM sessions)')
  }

  /** Only a hash is stored, so a copy of this database would not let anyone sign in. */
  private async startSession(user: string, was: string | null): Promise<string> {
    const token = randomToken()
    this.sql.exec('INSERT INTO sessions(hash, user_id, was, expires) VALUES(?, ?, ?, ?)', await hashOf(token), user, was, Date.now() + SESSION_DAYS * DAY)
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + 7 * DAY)
    return token
  }
}

const userOf = ({ id, name, email, google_sub, was }: UserRow & { was?: string | null }): User => ({
  id,
  name,
  email,
  guest: !google_sub,
  ...(was ? { was } : {}),
})

export const toBase64Url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
export const randomToken = (): string => toBase64Url(crypto.getRandomValues(new Uint8Array(32)))
export const sha256 = async (text: string): Promise<Uint8Array> => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
const hashOf = async (token: string): Promise<string> => toBase64Url(await sha256(token))
