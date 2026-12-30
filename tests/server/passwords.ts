// Signing up and in with a username and password, tested against the server itself.
import type { User } from '../../core/roles.ts'
import { Checks, LocalServer } from './local.ts'

const server = new LocalServer(8831)
const checks = new Checks()
const check = checks.check.bind(checks)

/** One browser: it keeps its session cookie. */
class Browser {
  cookie = ''
  async post(path: string, body: object, origin = server.site.slice(0, -1)): Promise<number> {
    const response = await fetch(new URL(path, server.site), { method: 'POST', body: JSON.stringify(body), headers: { origin, cookie: this.cookie } })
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
check('bad username', await new Browser().post('/api/sign-up', { username: 'a b', password: 'long enough' }), 400)
check('other site', await new Browser().post('/api/sign-up', { username: 'ravi', password: 'long enough' }, 'https://evil.example'), 403)

check('sign out', await first.post('/api/sign-out', {}), 200)
const second = new Browser()
check('wrong password', await second.post('/api/sign-in', { ...asha, password: 'wrong horse' }), 401)
check('unknown username', await second.post('/api/sign-in', { ...asha, username: 'nobody' }), 401)
// The account outlives its sessions: nothing above left one.
check('sign in again', await second.post('/api/sign-in', asha), 200)
check('same account', (await second.me())?.id, made?.id)

const guesser = new Browser()
for (let i = 1; i <= 5; i++) check(`guess ${i}`, await guesser.post('/api/sign-in', { ...asha, password: `guess number ${i}` }), 401)
check('then locked, even with the right one', await guesser.post('/api/sign-in', asha), 429)
check('someone signed in stays so', (await second.me())?.id, made?.id)

server.stop()
checks.finish()
