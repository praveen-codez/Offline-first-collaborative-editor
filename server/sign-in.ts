// Cookies, guests, passwords, and signing in with Google (OpenID Connect, authorization code flow with PKCE).
// https://developers.google.com/identity/openid-connect/openid-connect
import { readPlace } from '../core/branches.ts'
import type { User } from '../core/roles.ts'
import { randomToken, SESSION_DAYS, sha256, toBase64Url } from './accounts.ts'
import type { Env } from './worker.ts'

const MAX_NAME = 40
const FLOW_SECONDS = 600
const USERNAME = /^[a-z0-9_.-]{3,30}$/
const MIN_PASSWORD = 8
const MAX_PASSWORD = 200
// The ones guessed first. Only those long enough to be allowed at all.
const COMMON = new Set(['password', 'password1', 'password123', 'passw0rd', 'p@ssw0rd', '12345678', '123456789', '1234567890', '11111111', '87654321', 'qwertyui', 'qwerty123', 'qwertyuiop', '1q2w3e4r', '1qaz2wsx', 'iloveyou', 'sunshine', 'princess', 'football', 'baseball', 'superman', 'trustno1', 'welcome1', 'welcome123', 'admin123', 'abcd1234', 'abc12345', 'asdfghjk', 'letmein123', 'india123'])
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com']

/** What must still be true when Google sends the person back. Kept in a cookie on their browser meanwhile. */
interface Flow {
  state: string // proves that this browser asked to sign in
  nonce: string // ties Google's answer to this attempt
  verifier: string // proves to Google that we are the one who asked
  to: string // the document, and maybe branch, to return to
}

export const googleReady = (env: Env): boolean => !!env.GOOGLE_CLIENT_ID && !!env.GOOGLE_CLIENT_SECRET
export const accounts = (env: Env) => env.ACCOUNTS.getByName('accounts')

/** Who sent this request, or null. */
export async function userOf(request: Request, env: Env): Promise<User | null> {
  const token = tokenOf(request)
  return token ? accounts(env).who(token) : null
}

/** Browsers always say which site a request comes from when it matters. Other sites may not act for our people. */
export function isOwnOrigin(request: Request, required: boolean): boolean {
  const origin = request.headers.get('Origin')
  return origin ? URL.canParse(origin) && new URL(origin).host === new URL(request.url).host : !required
}

export async function api(request: Request, env: Env, path: string): Promise<Response> {
  if (path === '/api/me' && request.method === 'GET') return json({ user: await userOf(request, env), google: googleReady(env) })
  if (request.method !== 'POST') return new Response('Not found', { status: 404 })
  if (!isOwnOrigin(request, true)) return new Response('Wrong origin', { status: 403 })
  const token = tokenOf(request)
  if (path === '/api/sign-out') {
    if (token) await accounts(env).signOut(token)
    return json({ user: null, google: googleReady(env) }, [cookie(request, sessionName(request), '', 0)])
  }
  const body = (await request.json().catch(() => null)) as { name?: unknown; username?: unknown; password?: unknown } | null
  if (path === '/api/sign-up' || path === '/api/sign-in') return passwordSignIn(request, env, path === '/api/sign-up', body)
  const name = cleanName(body?.name)
  if (!name) return new Response('A name is needed', { status: 400 })
  if (path === '/api/name' && token) {
    const user = await accounts(env).rename(token, name)
    return user ? json({ user, google: googleReady(env) }) : new Response('Not signed in', { status: 401 })
  }
  if (path === '/api/guest') {
    const guest = await accounts(env).addGuest(name, addressOf(request))
    if (!guest) return new Response('Too many new guests', { status: 429 })
    return json({ user: guest.user, google: googleReady(env) }, [sessionCookie(request, guest.token)])
  }
  return new Response('Not found', { status: 404 })
}

async function passwordSignIn(request: Request, env: Env, isNew: boolean, body: { username?: unknown; password?: unknown } | null): Promise<Response> {
  const username = typeof body?.username === 'string' ? body.username.trim().toLowerCase() : ''
  const password = typeof body?.password === 'string' ? body.password : ''
  if (!USERNAME.test(username) || password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) {
    return new Response('Bad username or password', { status: 400 })
  }
  // Only when choosing one: an account made before a rule must still get in.
  if (isNew && isWeak(password, username)) return new Response('That password is too easy to guess', { status: 422 })
  const old = tokenOf(request)
  let token: string
  if (isNew) {
    const made = await accounts(env).signUp(username, password, addressOf(request), old)
    if (made === 'taken') return new Response('That username is taken', { status: 409 })
    if (made === 'many') return new Response('Too many new accounts', { status: 429 })
    token = made.token
  } else {
    const result = await accounts(env).signInWithPassword(username, password, addressOf(request), old)
    if (result === 'wrong') return new Response('Wrong username or password', { status: 401 })
    if (result === 'locked') return new Response('Too many tries', { status: 429 })
    token = result.token
  }
  return json({ user: await accounts(env).who(token), google: googleReady(env) }, [sessionCookie(request, token)])
}

/** Cloudflare sets this itself, so a visitor cannot choose it. */
const addressOf = (request: Request): string => request.headers.get('CF-Connecting-IP') ?? ''

/** Common, one character over and over, or made from the username. */
function isWeak(password: string, username: string): boolean {
  const lower = password.toLowerCase()
  const rest = lower.replaceAll(username, '')
  return COMMON.has(lower) || new Set(lower).size === 1 || rest.length < 4
}

/** Step 1: send the person to Google. */
export async function startSignIn(request: Request, env: Env): Promise<Response> {
  if (!googleReady(env)) return new Response('Google sign-in is not set up', { status: 404 })
  const url = new URL(request.url)
  const to = url.searchParams.get('to') ?? ''
  const flow: Flow = { state: randomToken(), nonce: randomToken(), verifier: randomToken(), to: readPlace(to) ? to : '' }
  const google = new URL(env.GOOGLE_AUTH_URL ?? 'https://accounts.google.com/o/oauth2/v2/auth')
  google.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!,
    redirect_uri: callbackOf(request),
    response_type: 'code',
    scope: 'openid email profile',
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: toBase64Url(await sha256(flow.verifier)),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString()
  return redirect(google.href, [cookie(request, flowName(request), toBase64Url(new TextEncoder().encode(JSON.stringify({ ...flow, device: deviceOf(request) }))), FLOW_SECONDS)])
}

/** Step 2: Google sends the person back with a code, which the server swaps for proof of who they are. */
export async function finishSignIn(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url)
  const flow = readFlow(request)
  const device = flow?.device ?? ''
  const forget = cookie(request, flowName(request), '', 0)
  const back = (result: string) => redirect(`/?${new URLSearchParams({ ...(device && { device }), 'sign-in': result })}${flow?.to ? `#${flow.to}` : ''}`, [forget])
  const code = url.searchParams.get('code')
  if (!googleReady(env) || !flow || !code || url.searchParams.get('state') !== flow.state) return back('failed')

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
  }).catch(() => null)
  const { id_token } = answer?.ok ? ((await answer.json().catch(() => ({}))) as { id_token?: unknown }) : {}
  const person = readIdToken(id_token, env.GOOGLE_CLIENT_ID!, flow.nonce)
  if (!person) return back('failed')
  const token = await accounts(env).signIn(person, tokenOf(request, device))
  const response = back('done')
  response.headers.append('Set-Cookie', sessionCookie(request, token, device))
  return response
}

/**
 * The token came straight from Google over HTTPS, so Google's documentation says its signature need not be
 * checked again. What it says still must be.
 */
function readIdToken(token: unknown, client: string, nonce: string): { sub: string; name: string; email: string } | null {
  if (typeof token !== 'string') return null
  const claims = decode(token.split('.')[1] ?? '')
  if (!claims) return null
  const { iss, aud, exp, sub, email, email_verified, name } = claims
  if (!GOOGLE_ISSUERS.includes(iss as string) || aud !== client || claims.nonce !== nonce) return null
  if (typeof exp !== 'number' || exp * 1000 < Date.now()) return null
  if (typeof sub !== 'string' || !sub || typeof email !== 'string' || email_verified !== true) return null
  return { sub, email: email.toLowerCase(), name: cleanName(name) ?? cleanName(email.split('@')[0]) ?? 'Someone' }
}

/** Reads base64url JSON. Null if it is not an object. */
function decode(text: string): Record<string, unknown> | null {
  try {
    const bytes = Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes))
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function cleanName(name: unknown): string | null {
  return typeof name === 'string' ? name.replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, MAX_NAME) || null : null
}

/* Cookies. The browser only sends "__Host-" cookies back to this exact site, and pages cannot read them.
   Local test servers have no https, so there they have a plain name. */
const isSecure = (request: Request): boolean => new URL(request.url).protocol === 'https:'
/** `?device=2` acts as another person in the same browser, so it needs its own session. */
const deviceOf = (request: Request): string => new URL(request.url).searchParams.get('device')?.match(/^\w{1,20}$/)?.[0] ?? ''
const sessionName = (request: Request, device = deviceOf(request)): string => `${isSecure(request) ? '__Host-' : ''}session${device && `-${device}`}`
const flowName = (request: Request): string => `${isSecure(request) ? '__Host-' : ''}sign-in`
const callbackOf = (request: Request): string => new URL('/auth/callback', request.url).href

function cookie(request: Request, name: string, value: string, seconds: number): string {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${isSecure(request) ? '; Secure' : ''}`
}
const sessionCookie = (request: Request, token: string, device?: string): string =>
  cookie(request, sessionName(request, device), token, SESSION_DAYS * 24 * 60 * 60)

function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('Cookie') ?? '').split(/;\s*/)) if (part.startsWith(`${name}=`)) return part.slice(name.length + 1)
  return null
}
const tokenOf = (request: Request, device?: string): string | null => readCookie(request, sessionName(request, device)) || null

function readFlow(request: Request): (Flow & { device: string }) | null {
  const flow = decode(readCookie(request, flowName(request)) ?? '') as Partial<Flow & { device: string }> | null
  if (!flow || typeof flow.state !== 'string' || typeof flow.nonce !== 'string' || typeof flow.verifier !== 'string') return null
  return { state: flow.state, nonce: flow.nonce, verifier: flow.verifier, to: String(flow.to ?? ''), device: /^\w{1,20}$/.test(flow.device ?? '') ? flow.device! : '' }
}

const NO_STORE = { 'Cache-Control': 'no-store' }
function json(value: unknown, cookies: string[] = []): Response {
  const response = Response.json(value, { headers: NO_STORE })
  for (const each of cookies) response.headers.append('Set-Cookie', each)
  return response
}
function redirect(to: string, cookies: string[]): Response {
  const response = new Response(null, { status: 303, headers: { ...NO_STORE, Location: to } })
  for (const each of cookies) response.headers.append('Set-Cookie', each)
  return response
}
