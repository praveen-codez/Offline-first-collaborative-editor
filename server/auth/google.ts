// Signing in with Google: OpenID Connect, authorization code flow with PKCE.
// https://developers.google.com/identity/openid-connect/openid-connect
import { createHash } from 'node:crypto'
import { readPlace } from '../../core/branches.ts'
import { cleanName, randomToken, type GooglePerson } from './accounts.ts'
import { deviceOf, readCookie, setCookie } from './browser.ts'

export interface GoogleSettings {
  /** Both are secrets. Without them there is no Google button. */
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  /** Only tests set these. */
  GOOGLE_AUTH_URL?: string
  GOOGLE_TOKEN_URL?: string
}
export const googleReady = (env: GoogleSettings): boolean => !!env.GOOGLE_CLIENT_ID && !!env.GOOGLE_CLIENT_SECRET

const ISSUERS = ['https://accounts.google.com', 'accounts.google.com']
const FLOW_SECONDS = 600

/** What must still be true when Google sends the person back. Kept in a cookie of their browser meanwhile. */
export interface Flow {
  state: string // proves that this browser asked to sign in
  nonce: string // ties Google's answer to this attempt
  verifier: string // proves to Google that we are the one who asked
  to: string // the document, and maybe branch, to return to
  device: string // see deviceOf
  ticket: string // set when Google is being added to an account
}

/** Step 1: where to send the person, and the cookie to give them. */
export function startGoogle(request: Request, env: GoogleSettings, to: unknown, ticket = ''): { url: string; cookie: string } {
  const flow: Flow = { state: randomToken(), nonce: randomToken(), verifier: randomToken(), to: typeof to === 'string' && readPlace(to) ? to : '', device: deviceOf(request), ticket }
  const url = new URL(env.GOOGLE_AUTH_URL ?? 'https://accounts.google.com/o/oauth2/v2/auth')
  url.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!,
    redirect_uri: callbackOf(request),
    response_type: 'code',
    scope: 'openid email profile',
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: createHash('sha256').update(flow.verifier).digest('base64url'),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString()
  // Google returns to one address for everybody, so this cookie cannot have the device in its name.
  return { url: url.href, cookie: setCookie(request, 'flow', Buffer.from(JSON.stringify(flow)).toString('base64url'), FLOW_SECONDS, '') }
}

/** The attempt this browser started, if there is one. */
export function readFlow(request: Request): Flow | null {
  const flow = decode(readCookie(request, 'flow', '') ?? '')
  const texts = ['state', 'nonce', 'verifier', 'to', 'device', 'ticket'].every((key) => typeof flow?.[key] === 'string')
  return texts && /^\w{0,20}$/.test(flow!.device as string) && (flow!.to === '' || readPlace(flow!.to as string)) ? (flow as unknown as Flow) : null
}

/** Step 2: Google sent the person back with a code, which is swapped for proof of who they are. */
export async function finishGoogle(request: Request, env: GoogleSettings, flow: Flow): Promise<GooglePerson | null> {
  const back = new URL(request.url).searchParams
  const code = back.get('code')
  if (!code || back.get('state') !== flow.state) return null
  const answer = await fetch(env.GOOGLE_TOKEN_URL ?? 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID!,
      client_secret: env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: callbackOf(request),
      grant_type: 'authorization_code',
      code_verifier: flow.verifier,
    }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null)
  const { id_token } = answer?.ok ? ((await answer.json().catch(() => ({}))) as { id_token?: unknown }) : {}
  return readIdToken(id_token, env.GOOGLE_CLIENT_ID!, flow.nonce)
}

/**
 * The token came straight from Google over HTTPS, so Google's documentation says its signature need not be
 * checked again. What it says still must be.
 */
function readIdToken(token: unknown, client: string, nonce: string): GooglePerson | null {
  const claims = typeof token === 'string' ? decode(token.split('.')[1] ?? '') : null
  if (!claims) return null
  const { iss, aud, exp, sub, email, email_verified, name } = claims
  if (!ISSUERS.includes(iss as string) || aud !== client || claims.nonce !== nonce) return null
  if (typeof exp !== 'number' || exp * 1000 < Date.now()) return null
  if (typeof sub !== 'string' || !sub || typeof email !== 'string' || !email || email_verified !== true) return null
  return { sub, email: email.toLowerCase(), name: cleanName(name) ?? cleanName(email.split('@')[0]) ?? 'Someone' }
}

const callbackOf = (request: Request): string => new URL('/auth/callback', request.url).href

/** Reads base64url JSON. Null if it is not an object. */
function decode(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(Buffer.from(text, 'base64url').toString())
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}
