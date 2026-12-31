// Who this browser is to the server, and everything the page can ask about accounts. The proof itself is a cookie
// that pages cannot read. What is kept here only lets the page open offline.
import type { Alerts, AccountInfo, JoinInfo, Me, Problem } from '../../core/account-messages.ts'
import { deviceName, localStore } from '../store.ts'

const ACCOUNT = 'account'
const LIMIT = 8000 // ms

/** Why something did not work. "offline": the server could not be reached. */
export type Trouble = Problem | 'offline'
export class Refused extends Error {
  readonly trouble: Trouble
  constructor(trouble: Trouble) {
    super(`The server answered: ${trouble}`)
    this.trouble = trouble
  }
}

export class Session {
  account: Me = { user: null, google: false }

  constructor() {
    try {
      this.account = { ...this.account, ...(JSON.parse(localStore.getItem(ACCOUNT) ?? '{}') as Partial<Me>) }
    } catch {
      // damaged: ask the server
    }
  }

  get signedIn(): boolean {
    return this.account.user?.guest === false
  }

  /** Asks the server who this is. If it cannot be reached, the last answer stays. */
  async refresh(limit = LIMIT): Promise<Me> {
    await call<Me>('me', undefined, limit).then((me) => this.keep(me), () => {})
    return this.account
  }

  /** Makes sure the server knows this person by this name, as a guest if they have not signed in. */
  async ensure(name: string): Promise<void> {
    const { user } = this.account
    if (user?.name === name) return
    const renamed = user && (await call<Me>('name', { name }).catch(() => null))
    this.keep(renamed || (await call<Me>('guest', { name })))
  }

  /** Returns the recovery codes, which are never shown again. */
  async signUp(username: string, password: string, email: string): Promise<string[]> {
    const { codes, ...me } = await call<Me & { codes: string[] }>('sign-up', { username, password, email })
    this.keep(me)
    return codes
  }
  async signIn(login: string, password: string): Promise<void> {
    this.keep(await call<Me>('sign-in', { login, password }))
  }
  async recover(login: string, code: string, password: string): Promise<void> {
    await call('recover', { login, code, password })
  }
  async signOut(): Promise<void> {
    this.keep(await call<Me>('sign-out', {}))
  }

  /** The server no longer knows this browser. A guest simply becomes a new one; an account must sign in again. */
  forget(): void {
    this.keep({ ...this.account, user: null })
  }

  /** Where to go to sign in with Google, and then come back to a document or branch. */
  googleLink(place: string | null): string {
    return `/auth/google?${new URLSearchParams({ ...(place && { to: place }), ...(deviceName && { device: deviceName }) })}`
  }
  /** The account that has the same address as the Google account that was just used, if that is still an open question. */
  joinInfo = (): Promise<JoinInfo | null> => call('join')
  /** Null: "that account is not mine". */
  async join(password: string | null): Promise<void> {
    this.keep(await call<Me>('google-join', password === null ? { apart: true } : { password }))
  }

  /* The account itself. `current` is the password it has now. */
  info = (): Promise<AccountInfo> => call('account')
  async rename(name: string): Promise<void> {
    this.keep(await call<Me>('name', { name }))
  }
  /** The first password of an account comes with recovery codes. */
  setPassword = (fields: { username?: string; password: string; current: string | null }): Promise<{ codes?: string[] }> => call('password', fields)
  /** Chooses or changes the username. `current` is needed only if it signs in, that is with a password. */
  async setUsername(username: string, current: string | null): Promise<void> {
    await call('username', { username, current })
    await this.refresh()
  }
  checkUsername = (username: string): Promise<{ free: boolean }> => call('check-username', { username })
  async setInk(ink: number | null): Promise<void> {
    await call('ink', { ink })
    await this.refresh()
  }
  deleteAccount = (confirm: string, current: string | null): Promise<unknown> => call('delete-account', { confirm, current })
  keepAccount = (): Promise<unknown> => call('keep-account', {})
  alerts = (): Promise<Alerts> => call('alerts')
  sawSignIns = (): Promise<unknown> => call('saw-sign-ins', {})
  sawShare = (document: string): Promise<unknown> => call('saw-share', { document })
  setIdle = (days: number): Promise<unknown> => call('idle', { days })
  setEmail = (email: string, current: string | null): Promise<unknown> => call('email', { email, current })
  renewCodes = async (current: string | null): Promise<string[]> => (await call<{ codes: string[] }>('codes', { current })).codes
  addGoogle = async (current: string | null, place: string | null): Promise<string> => (await call<{ url: string }>('google-link', { current, to: place })).url
  removeGoogle = (current: string | null): Promise<unknown> => call('google-unlink', { current })
  endSession = (id: string): Promise<unknown> => call('end-session', { id })
  signOutOthers = (): Promise<unknown> => call('sign-out-others', {})

  private keep(account: Me): void {
    this.account = account
    localStore.setItem(ACCOUNT, JSON.stringify(account))
  }
}

async function call<T>(action: string, body?: object, limit = LIMIT): Promise<T> {
  const query = deviceName ? `?device=${encodeURIComponent(deviceName)}` : ''
  let answer: Response
  let value: unknown
  try {
    answer = await fetch(`/api/${action}${query}`, { ...(body && { method: 'POST', body: JSON.stringify(body) }), signal: AbortSignal.timeout(limit) })
    value = await answer.json()
  } catch {
    throw new Refused('offline') // or something between us and the server answered in its place
  }
  if (!answer.ok) throw new Refused((value as { problem?: Problem } | null)?.problem ?? 'offline')
  return value as T
}

/** What to tell the person. */
export function explain(error: unknown): string {
  if (!(error instanceof Refused)) throw error
  return EXPLANATIONS[error.trouble]
}
const EXPLANATIONS: Record<Trouble, string> = {
  offline: 'The server could not be reached. Check your internet and try again.',
  bad: 'Something is missing. Check what you typed and try again.',
  origin: 'This page cannot reach its own server. Open it at its usual address.',
  'signed-out': 'You are no longer signed in. Sign in and try again.',
  wrong: 'That is not right. Check what you typed and try again.',
  locked: 'Too many tries. Wait 15 minutes, then try again.',
  many: 'Too many new people from this network. Try again in an hour.',
  username: 'Use 3 to 30 letters without accents, numbers, dots, dashes or underscores for the username.',
  email: 'That does not look like an email address.',
  taken: 'That username is taken. Choose another.',
  renamed: 'You have changed your username 3 times. Wait 30 days to change it again.',
  'email-taken': 'Another account uses that email address. Sign in to it, or leave the address out.',
  'google-taken': 'That Google account already signs in to another account here.',
  proof: 'Type your current password. If you have none, sign in with Google again and do this within 10 minutes.',
  'last-way': 'Google is your only way to sign in. Set a password first.',
  short: 'Use at least 12 characters. A few words in a row are easy to remember.',
  long: 'Use at most 200 characters.',
  common: 'That password is one of the first that get guessed. Choose something longer and less common.',
  personal: 'Leave your name and email address out of the password.',
}
