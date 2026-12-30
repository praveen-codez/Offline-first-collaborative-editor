// What a page and the server say to each other about accounts: the answers of /api/*.
import type { User } from './roles.ts'

/** Who this browser is. */
export interface Me {
  user: User | null
  google: boolean // people can sign in with Google on this server
}

/** What only the person themselves sees about their account. */
export interface AccountInfo {
  name: string
  username: string | null
  password: boolean // they have one
  email: string | null // typed by them, and not checked
  google: string | null // the address of the Google account that signs them in
  codes: number // recovery codes that still work
  sessions: SessionInfo[] // newest first
}
export interface SessionInfo {
  id: string
  device: string // such as "Edge on Windows"
  made: number // these times are only shown
  used: number
  current: boolean
}

/** Someone came from Google, and an account that never proved its email address has the same one. */
export interface JoinInfo {
  username: string
  email: string
}

/** Why something was not done. */
export type Problem =
  | 'bad' // the request makes no sense
  | 'origin' // it came from another site
  | 'signed-out'
  | 'wrong' // username, password or code. It does not say which.
  | 'locked' // too many wrong ones
  | 'many' // too many new accounts and guests from this network
  | 'username' // not one we allow
  | 'email' // not an address
  | 'taken' // the username
  | 'email-taken'
  | 'google-taken' // that Google account signs in to another account here
  | 'proof' // give the current password, or sign in with Google again
  | 'last-way' // without this nobody could sign in to the account
  | 'short' | 'long' | 'common' | 'personal' // about a new password
export const PROBLEM_STATUS: Record<Problem, number> = {
  bad: 400, origin: 403, 'signed-out': 401, wrong: 401, locked: 429, many: 429, username: 400, email: 400,
  taken: 409, 'email-taken': 409, 'google-taken': 409, proof: 403, 'last-way': 409,
  short: 422, long: 422, common: 422, personal: 422,
}
