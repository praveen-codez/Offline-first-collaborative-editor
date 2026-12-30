// Who this browser is to the server: someone signed in with Google or a password, or a guest. The proof itself is a cookie that
// pages cannot read. What is kept here only lets the page open offline.
import type { User } from '../core/roles.ts'
import { deviceName, localStore } from './store.ts'

const ACCOUNT = 'account'
const LIMIT = 8000 // ms

export interface Account {
  user: User | null
  google: boolean // people can sign in with Google on this server
}

export class Session {
  account: Account = { user: null, google: false }

  constructor() {
    try {
      this.account = { ...this.account, ...(JSON.parse(localStore.getItem(ACCOUNT) ?? '{}') as Partial<Account>) }
    } catch {
      // damaged: ask the server
    }
  }

  /** Asks the server who this is. If it cannot be reached, the last answer stays. */
  async refresh(limit = LIMIT): Promise<Account> {
    try {
      this.keep(await call('me', undefined, limit))
    } catch {
      // offline
    }
    return this.account
  }

  /** Makes sure the server knows this person by this name, as a guest if they have not signed in. */
  async ensure(name: string): Promise<void> {
    const { user } = this.account
    if (user?.name === name) return
    const answer = user ? await call('name', { name }).catch(() => null) : null
    this.keep(answer ?? (await call('guest', { name })))
  }

  /** Signs in, or signs up if `isNew`. Returns what to tell the person if it did not work. */
  async password(isNew: boolean, username: string, password: string): Promise<string | null> {
    try {
      this.keep(await call(isNew ? 'sign-up' : 'sign-in', { username, password }))
      return null
    } catch (error) {
      const status = error instanceof Refused ? error.status : 0
      if (status === 400) return 'Use 3 to 30 letters, numbers, dots, dashes or underscores, and a password of 8 or more characters.'
      if (status === 401) return 'Wrong username or password.'
      if (status === 409) return 'That username is taken. Choose another.'
      if (status === 422) return 'That password is too easy to guess. Avoid common ones and your username.'
      if (status === 429 && isNew) return 'Too many new accounts from this network. Try again in an hour.'
      if (status === 429) return 'Too many tries. Wait 15 minutes, then try again.'
      return 'The server could not be reached. Check your internet and try again.'
    }
  }

  /** The server no longer knows this browser. A guest simply becomes a new one; an account must sign in again. */
  forget(): void {
    this.keep({ ...this.account, user: null })
  }

  async signOut(): Promise<void> {
    this.keep(await call('sign-out', {}))
  }

  /** Where to go to sign in, and then come back to a document or branch. */
  signInLink(place: string | null): string {
    return `/auth/google?${new URLSearchParams({ ...(place && { to: place }), ...(deviceName && { device: deviceName }) })}`
  }

  private keep(account: Account): void {
    this.account = account
    localStore.setItem(ACCOUNT, JSON.stringify(account))
  }
}

export class Refused extends Error {
  readonly status: number
  constructor(action: string, status: number) {
    super(`/api/${action} answered ${status}`)
    this.status = status
  }
}

async function call(action: string, body?: object, limit = LIMIT): Promise<Account> {
  const query = deviceName ? `?device=${encodeURIComponent(deviceName)}` : ''
  const answer = await fetch(`/api/${action}${query}`, {
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(limit),
  })
  if (!answer.ok) throw new Refused(action, answer.status)
  return (await answer.json()) as Account
}
