// The web addresses of the accounts: /api/* for the page, and /auth/* for going to Google and back.
// Reads what was sent, asks the store, and turns the answer into HTTP. The rules themselves are in accounts.ts.
import { PROBLEM_STATUS, type Me, type Problem } from '../../core/account-messages.ts'
import { type AccountStore, type Browser, cleanName, SESSION_DAYS } from './accounts.ts'
import { describeDevice, isOwnOrigin, readBody, readCookie, setCookie } from './browser.ts'
import { finishGoogle, googleReady, readFlow, startGoogle, type GoogleSettings } from './google.ts'
import { networkOf } from './limits.ts'

const SESSION_SECONDS = SESSION_DAYS * 24 * 60 * 60
const JOIN_SECONDS = 600

interface Call {
  request: Request
  env: GoogleSettings
  store: AccountStore
  browser: Browser
  token: string // '' if they have none, which no session has
  body: Record<string, unknown>
}
type Answer = Response | Promise<Response>

/** Turns away what cannot be right, before it reaches the one object that holds all accounts. */
export function refuse(request: Request): Response | null {
  const { pathname: path } = new URL(request.url)
  const known = path === '/auth/google' || path === '/auth/callback' || (path.startsWith('/api/') && Object.hasOwn(request.method === 'GET' ? READ : CHANGE, path.slice(5)))
  if (!known || (request.method !== 'GET' && (request.method !== 'POST' || path.startsWith('/auth/')))) return new Response('Not found', { status: 404 })
  return request.method === 'POST' && !isOwnOrigin(request, true) ? problem('origin') : null
}

export async function answer(request: Request, store: AccountStore, env: GoogleSettings): Promise<Response> {
  const { pathname: path } = new URL(request.url)
  const token = readCookie(request, 'session')
  const browser: Browser = { network: networkOf(request.headers.get('CF-Connecting-IP')), device: describeDevice(request.headers.get('User-Agent')), token }
  const call = { request, env, store, browser, token: token ?? '', body: {} }
  if (path.startsWith('/auth/')) {
    if (!googleReady(env)) return new Response('Google sign-in is not set up', { status: 404 })
    return path === '/auth/google' ? leaveForGoogle(call) : returnFromGoogle(call)
  }
  const action = path.slice(5)
  if (request.method === 'GET') return READ[action]!(call)
  const body = await readBody(request)
  return body ? CHANGE[action]!({ ...call, body }) : problem('bad')
}

/* Questions, which change nothing */

const READ: Record<string, (call: Call) => Answer> = {
  // Asked whenever a page opens, so the cookie is renewed here for as long as its session.
  me: (call) => json(meOf(call, call.token), call.store.who(call.token) ? [sessionCookie(call, call.token)] : []),
  account: ({ store, token }) => {
    const info = store.infoOf(token)
    return info ? json(info) : problem('signed-out')
  },
  alerts: ({ store, token }) => json(store.alertsFor(token)),
  join: ({ request, store }) => json(store.joinInfo(readCookie(request, 'join') ?? '')),
}

/* Everything that changes something. `current` is the password they have now. */

const CHANGE: Record<string, (call: Call) => Answer> = {
  guest: (call) => {
    const name = cleanName(call.body.name)
    if (!name) return problem('bad')
    return entered(call, call.store.addGuest(name, call.browser))
  },
  name: (call) => {
    const name = cleanName(call.body.name)
    if (!name) return problem('bad')
    const user = call.store.rename(call.token, name)
    return user ? json({ user, google: googleReady(call.env) } satisfies Me) : problem('signed-out')
  },
  'sign-up': async (call) => {
    const { username, password, email } = call.body
    if (!isText(username) || !isText(password) || !isTextOrNone(email)) return problem('bad')
    return entered(call, await call.store.signUp({ username, password, email: email ?? null }, call.browser))
  },
  'sign-in': async (call) => {
    const { login, password } = call.body
    if (!isText(login) || !isText(password)) return problem('bad')
    return entered(call, await call.store.signIn(login, password, call.browser))
  },
  recover: async ({ store, browser, body: { login, code, password } }) => {
    if (!isText(login) || !isText(code) || !isText(password)) return problem('bad')
    return result(await store.recover(login, code, password, browser))
  },
  'google-join': async (call) => {
    const join = readCookie(call.request, 'join') ?? ''
    const { apart, password } = call.body
    if (apart !== true && !isText(password)) return problem('bad')
    const outcome = apart === true ? call.store.keepApart(join, call.browser) : await call.store.join(join, password as string, call.browser)
    return entered(call, outcome, [setCookie(call.request, 'join', '', 0)])
  },
  password: async ({ store, browser, token, body: { username, password, current } }) => {
    if (!isTextOrNone(username) || !isText(password) || !isTextOrNone(current)) return problem('bad')
    return result(await store.setPassword(token, { password, ...(username && { username }) }, current ?? null, browser))
  },
  username: async ({ store, browser, token, body: { username, current } }) => {
    if (!isText(username) || !isTextOrNone(current)) return problem('bad')
    return result(await store.setUsername(token, username, current ?? null, browser))
  },
  'check-username': ({ store, token, body: { username } }) => {
    if (!isText(username)) return problem('bad')
    const outcome = store.checkUsername(token, username)
    return typeof outcome === 'string' ? problem(outcome) : json(outcome)
  },
  email: async ({ store, browser, token, body: { email, current } }) => {
    if (!isTextOrNone(email) || !isTextOrNone(current)) return problem('bad')
    return result(await store.setEmail(token, email ?? null, current ?? null, browser))
  },
  codes: async ({ store, browser, token, body: { current } }) => {
    if (!isTextOrNone(current)) return problem('bad')
    return result(await store.renewCodes(token, current ?? null, browser))
  },
  'google-link': async ({ request, env, store, browser, token, body: { current, to } }) => {
    if (!googleReady(env) || !isTextOrNone(current)) return problem('bad')
    const allowed = await store.allowLink(token, current ?? null, browser)
    if (typeof allowed === 'string') return problem(allowed)
    const { url, cookie } = startGoogle(request, env, to, allowed.ticket)
    return json({ url }, [cookie])
  },
  'google-unlink': async ({ store, browser, token, body: { current } }) => {
    if (!isTextOrNone(current)) return problem('bad')
    return result(await store.unlinkGoogle(token, current ?? null, browser))
  },
  ink: ({ store, token, body: { ink } }) => {
    if (ink !== null && typeof ink !== 'number') return problem('bad')
    return result(store.setInk(token, ink))
  },
  'delete-account': async ({ store, browser, token, body: { confirm, current } }) => {
    if (!isText(confirm) || !isTextOrNone(current)) return problem('bad')
    const allowed = await store.mayDelete(token, confirm, current ?? null, browser)
    if (typeof allowed === 'string') return problem(allowed)
    store.scheduleDeletion(token)
    return result('done')
  },
  'keep-account': ({ store, token }) => result(store.keepAccount(token)),
  'saw-sign-ins': ({ store, token }) => {
    store.sawSignIns(token)
    return result('done')
  },
  'saw-share': ({ store, token, body: { document } }) => {
    if (!isText(document)) return problem('bad')
    store.sawShare(token, document)
    return result('done')
  },
  idle: ({ store, token, body: { days } }) => (typeof days === 'number' ? result(store.setIdle(token, days)) : problem('bad')),
  'end-session': ({ store, token, body: { id } }) => {
    if (!isText(id)) return problem('bad')
    store.endSession(token, id)
    return result('done')
  },
  'sign-out-others': ({ store, token }) => {
    store.endOthers(token)
    return result('done')
  },
  'sign-out': (call) => {
    call.store.signOut(call.token)
    return json({ user: null, google: googleReady(call.env) } satisfies Me, [setCookie(call.request, 'session', '', 0)])
  },
}

/* Google */

function leaveForGoogle({ request, env }: Call): Response {
  const { url, cookie } = startGoogle(request, env, new URL(request.url).searchParams.get('to'))
  return redirect(url, [cookie])
}

/** Back to the page, which reads from the address what happened. */
async function returnFromGoogle({ request, env, store, browser }: Call): Promise<Response> {
  const flow = readFlow(request)
  const { device = '', to = '', ticket = '' } = flow ?? {}
  const back = (what: string, cookies: string[] = []) =>
    redirect(`/?${new URLSearchParams({ ...(device && { device }), 'sign-in': what })}${to && `#${to}`}`, [setCookie(request, 'flow', '', 0, ''), ...cookies])
  const person = flow && (await finishGoogle(request, env, flow))
  if (!person) return back('failed')
  // The address of this request does not say which of the browser's people it is about, but the flow does.
  const token = readCookie(request, 'session', device)
  if (ticket) {
    const linked = store.linkGoogle(token ?? '', ticket, person)
    return back(linked === 'done' ? 'linked' : linked)
  }
  const outcome = store.google(person, { ...browser, token })
  if (outcome === 'many') return back('many')
  if ('join' in outcome) return back('join', [setCookie(request, 'join', outcome.join, JOIN_SECONDS, device)])
  // A new account is asked for a username, so that people can invite it by one.
  return back('made' in outcome ? 'new' : 'done', [setCookie(request, 'session', outcome.token, SESSION_SECONDS, device)])
}

/* Answers */

const meOf = ({ store, env }: Call, token: string): Me => ({ user: store.who(token)?.user ?? null, google: googleReady(env) })
const sessionCookie = ({ request }: Call, token: string): string => setCookie(request, 'session', token, SESSION_SECONDS)

/** Someone came in, as a guest or with an account. The token goes into a cookie only, never into the page. */
function entered(call: Call, outcome: { token: string; codes?: string[] } | Problem, cookies: string[] = []): Response {
  if (typeof outcome === 'string') return problem(outcome)
  const { token, codes } = outcome
  return json({ ...meOf(call, token), ...(codes && { codes }) }, [sessionCookie(call, token), ...cookies])
}
const result = (outcome: 'done' | { codes: string[] } | Problem): Response =>
  outcome === 'done' ? json({}) : typeof outcome === 'string' ? problem(outcome) : json(outcome)
const problem = (what: Problem): Response => json({ problem: what }, [], PROBLEM_STATUS[what])

const NO_STORE = { 'Cache-Control': 'no-store' }
function json(value: unknown, cookies: string[] = [], status = 200): Response {
  return withCookies(Response.json(value, { status, headers: NO_STORE }), cookies)
}
function redirect(to: string, cookies: string[]): Response {
  return withCookies(new Response(null, { status: 303, headers: { ...NO_STORE, Location: to } }), cookies)
}
function withCookies(response: Response, cookies: string[]): Response {
  for (const each of cookies) response.headers.append('Set-Cookie', each)
  return response
}

const isText = (value: unknown): value is string => typeof value === 'string'
const isTextOrNone = (value: unknown): value is string | null | undefined => value === null || value === undefined || isText(value)
