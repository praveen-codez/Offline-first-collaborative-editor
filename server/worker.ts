// The Worker entry. Only /ws/*, /api/*, /auth/* and /p/* reach it; the built site is served before it runs.
import { isBranchId, MAIN } from '../core/branches.ts'
import { isLinkCode } from '../core/links.ts'
import { isOwnOrigin, readCookie } from './auth/browser.ts'
import type { GoogleSettings } from './auth/google.ts'
import { identity, type Identity } from './auth/identity.ts'
import { refuse } from './auth/routes.ts'
import type { Page } from './page.ts'
import { pages } from './pages.ts'
import { VISITOR, type Room, type Visitor } from './room.ts'

export { Identity } from './auth/identity.ts'
export { Page } from './page.ts'
export { Room } from './room.ts'

export interface Env extends GoogleSettings {
  ROOM: DurableObjectNamespace<Room>
  IDENTITY: DurableObjectNamespace<Identity>
  PAGE: DurableObjectNamespace<Page>
  /** To read reports about public pages and take pages down. A secret; without it nobody can. */
  ADMIN_KEY?: string
  /** Only for tests: how many milliseconds a deleted document waits before it is erased. */
  ERASE_AFTER?: string
}

export default {
  async fetch(request, env) {
    const { pathname: path, searchParams } = new URL(request.url)
    if (path.startsWith('/p/')) return pages(request, env)
    if (path.startsWith('/api/') || path.startsWith('/auth/')) return refuse(request) ?? identity(env).fetch(request)
    const docId = path.match(/^\/ws\/([0-9a-f]{32})$/)?.[1]
    if (!docId) return new Response('Not found', { status: 404 })
    const branch = searchParams.get('branch') ?? MAIN
    if (branch !== MAIN && !isBranchId(branch)) return new Response('Not found', { status: 404 })
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 })
    // Cookies are sent with connections from other sites too, so those must be turned away here.
    if (!isOwnOrigin(request, false)) return new Response('Wrong origin', { status: 403 })
    const token = readCookie(request, 'session')
    const known = token ? await identity(env).open(token, docId) : null
    const code = searchParams.get('link')
    const headers = new Headers(request.headers)
    const visitor: Visitor = { docId, branch, user: known?.user ?? null, session: known?.session ?? null, ...(code && isLinkCode(code) && { link: code }) }
    headers.set(VISITOR, encodeURIComponent(JSON.stringify(visitor)))
    return env.ROOM.getByName(docId).fetch(new Request(request, { headers }))
  },
} satisfies ExportedHandler<Env>
