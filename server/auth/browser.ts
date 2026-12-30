// What a request says about the browser that sent it: its cookies, its site, its device, and a small body.

/* Cookies. The browser sends "__Host-" ones only to this exact site, and pages cannot read them.
   Local servers have no https, so there they have a plain name. */

/** session: who they are. flow: a sign-in with Google that is under way. join: a question that is still open. */
export type CookieName = 'session' | 'flow' | 'join'

const isSecure = (request: Request): boolean => new URL(request.url).protocol === 'https:'
/** `?device=2` acts as another person in the same browser, so it has cookies of its own. */
export const deviceOf = (request: Request): string => new URL(request.url).searchParams.get('device')?.match(/^\w{1,20}$/)?.[0] ?? ''
const fullName = (request: Request, name: CookieName, device: string): string => `${isSecure(request) ? '__Host-' : ''}${name}${device && `-${device}`}`

export function readCookie(request: Request, name: CookieName, device = deviceOf(request)): string | null {
  const start = `${fullName(request, name, device)}=`
  const found = (request.headers.get('Cookie') ?? '').split(/;\s*/).find((part) => part.startsWith(start))
  return found?.slice(start.length) || null
}

/** The value of a Set-Cookie header. With 0 seconds the browser forgets the cookie. */
export const setCookie = (request: Request, name: CookieName, value: string, seconds: number, device = deviceOf(request)): string =>
  `${fullName(request, name, device)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${isSecure(request) ? '; Secure' : ''}`

/** Browsers always say which site a request comes from when it matters. Other sites may not act for our people. */
export function isOwnOrigin(request: Request, required: boolean): boolean {
  const origin = request.headers.get('Origin')
  return origin ? URL.canParse(origin) && new URL(origin).host === new URL(request.url).host : !required
}

const MOST_BODY = 10_000 // bytes

/** The JSON object in a request. Null if there is none, or if it is too large, and then the rest is not even read. */
export async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const reader = request.body?.getReader()
  const decoder = new TextDecoder()
  let text = ''
  for (let size = 0; ; ) {
    const { done, value } = (await reader?.read()) ?? { done: true, value: undefined }
    if (done) break
    size += value.byteLength
    if (size > MOST_BODY) {
      await reader!.cancel()
      return null
    }
    text += decoder.decode(value, { stream: true })
  }
  try {
    const value: unknown = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const BROWSERS = [['Edge', /Edg(e|A|iOS)?\//], ['Opera', /OPR\//], ['Samsung Internet', /SamsungBrowser\//], ['Firefox', /(Firefox|FxiOS)\//], ['Chrome', /(Chrome|CriOS)\//], ['Safari', /Safari\//]] as const
const SYSTEMS = [['iPhone', /iPhone/], ['iPad', /iPad/], ['Android', /Android/], ['Windows', /Windows/], ['Mac', /Macintosh/], ['ChromeOS', /CrOS/], ['Linux', /Linux/]] as const

/** A short name for the list of devices. The order matters, as most browsers also claim to be Chrome and Safari. */
export function describeDevice(agent: string | null): string {
  const browser = BROWSERS.find(([, pattern]) => pattern.test(agent ?? ''))?.[0]
  const system = SYSTEMS.find(([, pattern]) => pattern.test(agent ?? ''))?.[0]
  return browser && system ? `${browser} on ${system}` : (browser ?? system ?? 'Unknown device')
}
