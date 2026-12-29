// Who this browser is to the server: someone signed in with Google, or a guest. The proof itself is a cookie that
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

async function call(action: string, body?: object, limit = LIMIT): Promise<Account> {
  const query = deviceName ? `?device=${encodeURIComponent(deviceName)}` : ''
  const answer = await fetch(`/api/${action}${query}`, {
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(limit),
  })
  if (!answer.ok) throw new Error(`/api/${action} answered ${answer.status}`)
  return (await answer.json()) as Account
}
