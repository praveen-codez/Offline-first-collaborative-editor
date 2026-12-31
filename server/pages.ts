// The addresses under /p/: reading a public page, reporting one, and for whoever runs the site, seeing the reports
// and taking a page down.
import { isPageName, LONGEST_REPORT } from '../core/publish.ts'
import { isOwnOrigin } from './auth/browser.ts'
import { identity } from './auth/identity.ts'
import { networkOf } from './auth/limits.ts'
import { PAGE_HEADERS } from './page.ts'
import type { Env } from './worker.ts'

const MOST_FORM = 10_000 // bytes

const say = (text: string, status = 200): Response =>
  new Response(`<!doctype html><meta charset="utf-8"><title>Report</title><p>${text}</p>`, { status, headers: PAGE_HEADERS })
const notFound = () => new Response('Not found', { status: 404 })

export async function pages(request: Request, env: Env): Promise<Response> {
  const { pathname: path } = new URL(request.url)
  if (path.startsWith('/p/admin/')) return admin(request, env, path.slice(9))
  const [, name = '', report] = path.match(/^\/p\/([^/]+)(\/report)?$/) ?? []
  if (!isPageName(name)) return notFound()
  if (!report) return request.method === 'GET' || request.method === 'HEAD' ? env.PAGE.getByName(name).fetch(request) : notFound()
  if (request.method !== 'POST' || !isOwnOrigin(request, true)) return notFound()
  if (Number(request.headers.get('Content-Length') ?? Infinity) > MOST_FORM) return say('That is too long.', 413)
  const reason = new URLSearchParams(await request.text()).get('reason')?.trim().slice(0, LONGEST_REPORT)
  if (!reason) return say('Say what is wrong with the page.', 400)
  const taken = await identity(env).report(name, reason, networkOf(request.headers.get('CF-Connecting-IP')))
  return taken ? say('Thank you. The report was sent.') : say('Too many reports from your network. Try again later.', 429)
}

/** Only with the secret ADMIN_KEY, and not there at all without one. See scripts/reports.ts. */
async function admin(request: Request, env: Env, action: string): Promise<Response> {
  if (!env.ADMIN_KEY || request.headers.get('Authorization') !== `Bearer ${env.ADMIN_KEY}`) return notFound()
  if (action === 'reports' && request.method === 'GET') return Response.json(await identity(env).reports())
  const name = new URL(request.url).searchParams.get('page') ?? ''
  if (action !== 'block' || request.method !== 'POST' || !isPageName(name)) return notFound()
  await env.PAGE.getByName(name).block()
  return new Response('Blocked')
}
