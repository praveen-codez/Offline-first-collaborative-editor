import { expect, it } from 'vitest'
import { describeDevice, isOwnOrigin, readBody, readCookie, setCookie } from '../../server/auth/browser.ts'

const post = (body: BodyInit | null, headers: Record<string, string> = {}) => new Request('https://editor.example/api/name', { method: 'POST', body, headers })

it('names a device from what its browser says', () => {
  const says = {
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0': 'Edge on Windows',
    'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36': 'Chrome on Android',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1': 'Safari on iPhone',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0': 'Firefox on Mac',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 OPR/120.0': 'Opera on Linux',
    '<script>alert(1)</script>': 'Unknown device',
  }
  for (const [agent, name] of Object.entries(says)) expect(describeDevice(agent)).toBe(name)
  expect(describeDevice(null)).toBe('Unknown device')
})
it('knows its own site', () => {
  expect(isOwnOrigin(post('{}', { origin: 'https://editor.example' }), true)).toBe(true)
  for (const origin of ['https://evil.example', 'https://editor.example.evil.example', 'null', 'not a url']) expect(isOwnOrigin(post('{}', { origin }), true)).toBe(false)
  expect(isOwnOrigin(post('{}'), true)).toBe(false)
  expect(isOwnOrigin(post('{}'), false)).toBe(true)
})
it('reads a small object, and nothing else', async () => {
  expect(await readBody(post('{"name":"Asha"}'))).toEqual({ name: 'Asha' })
  for (const bad of ['', '[1]', '"text"', 'null', '{', `{"name":"${'x'.repeat(10_000)}"}`]) expect(await readBody(post(bad))).toBe(null)
  // Without a stated length, it is counted while it arrives.
  const endless = new ReadableStream({ pull: (to) => to.enqueue(new Uint8Array(4096)) })
  expect(await readBody(new Request('https://editor.example/', { method: 'POST', body: endless, duplex: 'half' } as RequestInit))).toBe(null)
})
it('makes cookies that pages and other sites cannot read', () => {
  const line = setCookie(post(null), 'session', 'abc', 60)
  expect(line).toBe('__Host-session=abc; Path=/; HttpOnly; SameSite=Lax; Max-Age=60; Secure')
  expect(readCookie(new Request('https://editor.example/', { headers: { cookie: 'a=1; __Host-session=abc; b=2' } }), 'session')).toBe('abc')
  expect(readCookie(new Request('https://editor.example/', { headers: { cookie: 'session=abc' } }), 'session')).toBe(null)
})
it('gives each ?device= its own cookies', () => {
  const second = new Request('http://127.0.0.1/?device=2', { headers: { cookie: 'session=one; session-2=two' } })
  expect(readCookie(second, 'session')).toBe('two')
  expect(readCookie(new Request('http://127.0.0.1/?device=a;b', { headers: { cookie: 'session=one' } }), 'session')).toBe('one')
})
