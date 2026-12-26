// A stand-in for Google's sign-in, for local tests. It signs in whoever `next` names, without asking.
import { createHash, randomBytes } from 'node:crypto'
import http from 'node:http'

export interface GooglePerson {
  sub: string
  name: string
  email: string
  verified?: boolean
}

export class StandInGoogle {
  next: GooglePerson = { sub: '1', name: 'Praveen', email: 'praveen@example.com' }
  /** Changes what the next identity token says. */
  spoil: Record<string, unknown> = {}
  readonly settings: Record<string, string>
  private readonly codes = new Map<string, { person: GooglePerson; asked: URLSearchParams }>()
  private readonly port: number
  private readonly server = http.createServer((request, response) => void this.answer(request, response))

  constructor(port: number) {
    this.port = port
    const site = `http://127.0.0.1:${port}`
    this.settings = { GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-only', GOOGLE_AUTH_URL: `${site}/auth`, GOOGLE_TOKEN_URL: `${site}/token` }
  }
  start = () => new Promise<void>((done) => this.server.listen(this.port, '127.0.0.1', done))
  stop = () => void this.server.close()

  private async answer(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const url = new URL(request.url!, 'http://x')
    if (url.pathname === '/auth') {
      const code = randomBytes(12).toString('hex')
      this.codes.set(code, { person: this.next, asked: url.searchParams })
      const back = new URL(url.searchParams.get('redirect_uri')!)
      back.search = new URLSearchParams({ code, state: url.searchParams.get('state')! }).toString()
      response.writeHead(302, { location: back.href }).end()
      return
    }
    let body = ''
    for await (const part of request) body += part
    const form = new URLSearchParams(body)
    const known = this.codes.get(form.get('code') ?? '')
    this.codes.delete(form.get('code') ?? '') // a code works once
    const fits =
      known &&
      form.get('client_secret') === 'test-only' &&
      form.get('grant_type') === 'authorization_code' &&
      form.get('redirect_uri') === known.asked.get('redirect_uri') &&
      createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') === known.asked.get('code_challenge')
    if (!fits) {
      response.writeHead(400).end('{"error":"invalid_grant"}')
      return
    }
    const { sub, name, email, verified = true } = known.person
    const claims = {
      iss: 'https://accounts.google.com', aud: known.asked.get('client_id'), sub, name, email, email_verified: verified,
      nonce: known.asked.get('nonce'), exp: Math.floor(Date.now() / 1000) + 3600, ...this.spoil,
    }
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id_token: `${encode({ alg: 'none' })}.${encode(claims)}.` }))
  }
}
