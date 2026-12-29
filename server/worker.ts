// The Worker entry. Only /ws/*, /api/* and /auth/* reach it; the built site is served before it runs.
import { isBranchId, MAIN } from '../core/branches.ts'
import type { Accounts } from './accounts.ts'
import { VISITOR, type Room, type Visitor } from './room.ts'
import { api, finishSignIn, googleReady, isOwnOrigin, startSignIn, userOf } from './sign-in.ts'

export { Accounts } from './accounts.ts'
export { Room } from './room.ts'

export interface Env {
  ROOM: DurableObjectNamespace<Room>
  ACCOUNTS: DurableObjectNamespace<Accounts>
  /** Both are secrets. Without them there is no sign-in, and guests may make documents. */
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  /** Only tests set these. */
  GOOGLE_AUTH_URL?: string
  GOOGLE_TOKEN_URL?: string
}

export default {
  async fetch(request, env) {
    const { pathname: path, searchParams } = new URL(request.url)
    if (path.startsWith('/api/')) return api(request, env, path)
    if (path === '/auth/google') return startSignIn(request, env)
    if (path === '/auth/callback') return finishSignIn(request, env)
    const docId = path.match(/^\/ws\/([0-9a-f]{32})$/)?.[1]
    if (!docId) return new Response('Not found', { status: 404 })
    const branch = searchParams.get('branch') ?? MAIN
    if (branch !== MAIN && !isBranchId(branch)) return new Response('Not found', { status: 404 })
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 })
    // Cookies are sent with connections from other sites too, so those must be turned away here.
    if (!isOwnOrigin(request, false)) return new Response('Wrong origin', { status: 403 })
    const headers = new Headers(request.headers)
    const visitor: Visitor = { docId, branch, user: await userOf(request, env), google: googleReady(env) }
    headers.set(VISITOR, encodeURIComponent(JSON.stringify(visitor)))
    return env.ROOM.getByName(docId).fetch(new Request(request, { headers }))
  },
} satisfies ExportedHandler<Env>
