// A browser without a page: it keeps cookies for one site, and can go to the stand-in for Google and back.
import { randomBytes } from 'node:crypto'
import { connect } from 'node:net'
import type { Me } from '../../core/account-messages.ts'
import type { User } from '../../core/roles.ts'

export const PASSWORD = 'correct horse battery'

export class Browser {
  cookies = new Map<string, string>()
  readonly site: string
  /** Where it seems to connect from. Each has its own limits. */
  network: string
  constructor(site: string, network = '203.0.113.1') {
    this.site = site
    this.network = network
  }
  get header(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ')
  }
  async go(address: string, options: RequestInit = {}): Promise<Response> {
    const own = address.startsWith('/') || address.startsWith(this.site)
    const response = await fetch(new URL(address, this.site), {
      redirect: 'manual',
      ...options,
      headers: { ...(own && { cookie: this.header, 'CF-Connecting-IP': this.network }), ...options.headers },
    })
    for (const line of own ? response.headers.getSetCookie() : []) {
      const [, name, value] = line.match(/^([^=]+)=([^;]*)/)!
      if (value) this.cookies.set(name!, value)
      else this.cookies.delete(name!)
    }
    return response
  }
  post(path: string, body: object = {}, origin = this.site.slice(0, -1)): Promise<Response> {
    return this.go(path, { method: 'POST', body: JSON.stringify(body), headers: { origin } })
  }
  /** What the server answers: "ok", or the problem. */
  async ask(action: string, body: object = {}): Promise<string> {
    const response = await this.post(`/api/${action}`, body)
    return response.ok ? 'ok' : ((await response.json()) as { problem: string }).problem
  }
  async read<T>(action: string): Promise<T> {
    return (await (await this.go(`/api/${action}`)).json()) as T
  }
  me = async (): Promise<User | null> => (await this.read<Me>('me')).user

  /** Goes to Google and back, and returns the page it ends on. */
  async google({ to = '', change = (back: string) => back, url = '' } = {}): Promise<string> {
    const toGoogle = url || (await this.go(`/auth/google?to=${to}`)).headers.get('location')!
    const back = change((await this.go(toGoogle)).headers.get('location')!)
    return (await this.go(back)).headers.get('location')!
  }
  /** A connection that does as it likes: it goes on sending after the server closed it. */
  async stubborn(path: string): Promise<{ send: (frame: Uint8Array) => void; end: () => void }> {
    const { hostname, port, host } = new URL(this.site)
    const socket = connect(Number(port), hostname)
    socket.write(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\nCookie: ${this.header}\r\n\r\n`)
    await new Promise((resolve) => socket.once('data', resolve))
    socket.on('error', () => {}) // the server may cut it off, which is fine
    // One binary frame, up to 64 KB, with a mask of zeros.
    const send = (frame: Uint8Array) => void socket.write(Buffer.concat([Buffer.from([0x82, 0xfe, frame.length >> 8, frame.length & 255, 0, 0, 0, 0]), frame]))
    return { send, end: () => void socket.destroy() }
  }
  /** Opens a document's connection, and says when the server closed it. */
  connect(path: string): { closed: Promise<string>; opened: Promise<string>; socket: WebSocket } {
    const socket = new WebSocket(new URL(path, this.site.replace('http', 'ws')).href, { headers: { cookie: this.header } } as never)
    return {
      socket,
      opened: new Promise((resolve) => {
        socket.addEventListener('open', () => resolve('opened'))
        socket.addEventListener('error', () => resolve('refused'))
      }),
      // The state changes when the server says so. The event comes only after both sides have said goodbye.
      closed: new Promise((resolve) => {
        const look = setInterval(() => {
          if (socket.readyState < WebSocket.CLOSING) return
          clearInterval(look)
          resolve('closed')
        }, 20)
      }),
    }
  }
}
