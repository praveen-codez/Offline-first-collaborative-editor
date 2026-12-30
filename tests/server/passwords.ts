// Signing up and in with a username and password, tested against the server itself.
import type { User } from '../../core/roles.ts'
import { Checks, LocalServer } from './local.ts'

const server = new LocalServer(8831)
const checks = new Checks()
const check = checks.check.bind(checks)

/** One browser: it keeps its session cookie. */
class Browser {
  cookie = ''
  readonly address: string
  constructor(address = '203.0.113.1') {
    this.address = address
  }
  async post(path: string, body: object, origin = server.site.slice(0, -1)): Promise<number> {
    const response = await fetch(new URL(path, server.site), { method: 'POST', body: JSON.stringify(body), headers: { origin, cookie: this.cookie, 'CF-Connecting-IP': this.address } })
    const [set] = response.headers.getSetCookie()
    if (set) this.cookie = set.split(';')[0]!
    return response.status
  }
  async me(): Promise<User | null> {
    const response = await fetch(new URL('/api/me', server.site), { headers: { cookie: this.cookie } })
    return ((await response.json()) as { user: User | null }).user
  }
}

await server.start()
const asha = { username: 'Asha', password: 'correct horse' }

const first = new Browser()
await first.post('/api/guest', { name: 'Visitor' })
const guest = await first.me()
check('sign up', await first.post('/api/sign-up', asha), 200)
const made = await first.me()
check('is not a guest', made?.guest, false)
check('name is the username', made?.name, 'asha')
check('has no email', made?.email, null)
check('remembers the guest they were', made?.was, guest?.id)
check('username taken, any case', await new Browser().post('/api/sign-up', { ...asha, username: 'ASHA' }), 409)
check('short password', await new Browser().post('/api/sign-up', { username: 'ravi', password: 'short' }), 400)
for (const [what, password] of [['common', '12345678'], ['common, other case', 'PassWord123'], ['one character', 'zzzzzzzzzz'], ['the username', 'kavitha1'], ['the username twice', 'kavithakavitha']] as const) {
  check(`weak password: ${what}`, await new Browser().post('/api/sign-up', { username: 'kavitha', password }), 422)
}
check('username inside a long password', await new Browser().post('/api/sign-up', { username: 'kavitha', password: 'kavitha-likes-rain' }), 200)
check('bad username', await new Browser().post('/api/sign-up', { username: 'a b', password: 'long enough' }), 400)
check('other site', await new Browser().post('/api/sign-up', { username: 'ravi', password: 'long enough' }, 'https://evil.example'), 403)

check('sign out', await first.post('/api/sign-out', {}), 200)
const second = new Browser()
check('wrong password', await second.post('/api/sign-in', { ...asha, password: 'wrong horse' }), 401)
check('unknown username', await second.post('/api/sign-in', { ...asha, username: 'nobody' }), 401)
// The account outlives its sessions: nothing above left one.
check('sign in again', await second.post('/api/sign-in', asha), 200)
check('same account', (await second.me())?.id, made?.id)

const guesser = new Browser('198.51.100.7')
for (let i = 1; i <= 5; i++) check(`guess ${i}`, await guesser.post('/api/sign-in', { ...asha, password: `guess number ${i}` }), 401)
check('that address must wait, even with the right one', await guesser.post('/api/sign-in', asha), 429)
check('the owner, elsewhere, still gets in', await new Browser().post('/api/sign-in', asha), 200)

// Many addresses together: ten of them, five guesses each.
for (let address = 1; address <= 10; address++) {
  const one = new Browser(`192.0.2.${address}`)
  for (let i = 1; i <= 5; i++) await one.post('/api/sign-in', { ...asha, password: `guess number ${i}` })
}
check('after fifty, everyone must wait', await new Browser().post('/api/sign-in', asha), 429)
check('someone signed in stays so', (await second.me())?.id, made?.id)

const crowd = '198.51.100.99'
for (let i = 1; i <= 59; i++) await new Browser(crowd).post('/api/guest', { name: `Person ${i}` })
check('the sixtieth from one address', await new Browser(crowd).post('/api/sign-up', { username: 'last-one', password: 'long enough' }), 200)
check('then no more guests', await new Browser(crowd).post('/api/guest', { name: 'Extra' }), 429)
check('nor accounts', await new Browser(crowd).post('/api/sign-up', { username: 'one-more', password: 'long enough' }), 429)
check('others are not affected', await new Browser('198.51.100.100').post('/api/guest', { name: 'Neighbour' }), 200)

server.stop()
checks.finish()
