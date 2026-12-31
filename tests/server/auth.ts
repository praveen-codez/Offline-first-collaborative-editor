// Accounts over the web: every address of /api/* and /auth/*, tested against the server itself.
// The rules in detail are in tests/auth/accounts.test.ts; this checks that they are what the server does.
import * as Y from 'yjs'
import type { AccountInfo, JoinInfo } from '../../core/account-messages.ts'
import { createDoc, textOf } from '../../core/doc.ts'
import { MessageType, pack, unpack } from '../../core/protocol.ts'
import type { User } from '../../core/roles.ts'
import { Browser, PASSWORD } from './browser.ts'
import { StandInGoogle } from './google.ts'
import { Checks, LocalServer } from './local.ts'

const google = new StandInGoogle(8834)
const server = new LocalServer(8833, undefined, google.settings)
const checks = new Checks()
const check = checks.check.bind(checks)
const PLACE = 'ab'.repeat(16)
let networks = 0
/** A new browser on a network of its own. */
const fresh = (network = `203.0.113.${++networks}`) => new Browser(server.site, network)
const account = async (username: string, email?: string): Promise<Browser & { codes: string[] }> => {
  const browser = fresh()
  const response = await browser.post('/api/sign-up', { username, password: PASSWORD, email })
  return Object.assign(browser, { codes: ((await response.json()) as { codes: string[] }).codes })
}
const infoOf = (browser: Browser) => browser.read<AccountInfo>('account')
const within = <T>(promise: Promise<T>, ms = 3000): Promise<T | string> => Promise.race([promise, new Promise<string>((r) => setTimeout(() => r('nothing happened'), ms))])

/** A message that adds this text, as a page would send it. */
function change(text: string): Uint8Array {
  const doc = createDoc()
  textOf(doc).insert(0, text)
  return pack(MessageType.change, 1, Y.encodeStateAsUpdate(doc))
}
/** The text the server has now, asked for over an open connection. */
async function textOn(socket: WebSocket): Promise<string> {
  socket.binaryType = 'arraybuffer'
  await new Promise((r) => setTimeout(r, 300))
  const answer = new Promise<string>((resolve) => socket.addEventListener('message', ({ data }) => {
    const { type, data: update } = unpack(data as ArrayBuffer)
    if (type !== MessageType.missing) return
    const doc = createDoc()
    Y.applyUpdate(doc, update)
    resolve(textOf(doc).toString())
  }))
  socket.send(pack(MessageType.hello, 0, Y.encodeStateVector(createDoc())))
  return within(answer)
}

async function requests(): Promise<void> {
  const browser = fresh()
  check('a new browser is nobody', await browser.me(), null)
  const response = await browser.post('/api/guest', { name: '  Asha \n K ' })
  const line = response.headers.getSetCookie()[0]!
  check('the cookie is not for pages or other sites', /; HttpOnly; SameSite=Lax; Max-Age=15552000/.test(line), true)
  const text = await response.text()
  check('a name makes a guest', (JSON.parse(text) as { user: User }).user.name, 'Asha K')
  check('the token is only in the cookie', text.includes(line.match(/=([^;]+)/)![1]!), false)
  check('nothing about people is kept by caches', response.headers.get('cache-control'), 'no-store')
  check('it is remembered', (await browser.me())?.name, 'Asha K')
  check('each visit renews the cookie', (await browser.go('/api/me')).headers.getSetCookie().length, 1)
  check('other sites may not act for people', (await browser.post('/api/name', { name: 'Mallory' }, 'https://evil.example')).status, 403)
  check('nor a request that does not say where it is from', (await browser.go('/api/name', { method: 'POST', body: '{"name":"M"}' })).status, 403)
  check('nor a link', (await browser.go('/api/sign-out')).status, 404)
  const foreign = new WebSocket(`${server.socketUrl(PLACE)}`, { headers: { origin: 'https://evil.example', cookie: browser.header } } as never)
  check('nor open a document with their cookies', await new Promise((resolve) => {
    foreign.onopen = () => resolve('opened')
    foreign.onerror = () => resolve('refused')
  }), 'refused')
  for (const path of ['/api/', '/api/constructor', '/api/__proto__', '/api/who', '/auth/']) check(`there is no ${path}`, (await browser.post(path)).status, 404)
  check('a huge request is refused', await browser.ask('name', { name: 'x'.repeat(20_000) }), 'bad')
  check('and so is one of the wrong kind', await browser.ask('sign-in', { login: { $ne: null }, password: ['x'] }), 'bad')
  check('a guest has no account', (await browser.go('/api/account')).status, 401)
}

async function passwords(): Promise<void> {
  const first = fresh()
  await first.post('/api/guest', { name: 'Visitor' })
  const guest = await first.me()
  check('signing up', await first.ask('sign-up', { username: 'Meera', password: PASSWORD, email: 'Meera@Example.com' }), 'ok')
  const made = await first.me()
  check('is an account', `${made?.name} ${made?.username} ${made?.guest} ${made?.email}`, 'Meera meera false null')
  check('and remembers the guest it was', made?.was, guest?.id)
  check('eight recovery codes', (await infoOf(first)).codes, 8)
  check('a taken username', await fresh().ask('sign-up', { username: 'MEERA', password: PASSWORD }), 'taken')
  check('a weak password', await fresh().ask('sign-up', { username: 'kavitha', password: 'password1234' }), 'common')
  check('signing out', await first.ask('sign-out'), 'ok')
  check('ends it', await first.me(), null)
  const second = fresh()
  check('a wrong password', await second.ask('sign-in', { login: 'meera', password: 'wrong horse battery' }), 'wrong')
  check('a name that does not exist', await second.ask('sign-in', { login: 'nobody', password: PASSWORD }), 'wrong')
  check('with the email address', await second.ask('sign-in', { login: 'meera@example.com', password: PASSWORD }), 'ok')
  check('it is the same person', (await second.me())?.id, made?.id)

  const thief = fresh()
  for (let i = 0; i < 5; i++) await thief.ask('sign-in', { login: 'meera', password: `wrong horse battery ${i}` })
  check('after five wrong ones, wait', (await thief.post('/api/sign-in', { login: 'meera', password: PASSWORD })).status, 429)
  check('elsewhere the owner still gets in', await fresh().ask('sign-in', { login: 'meera', password: PASSWORD }), 'ok')
  // The same home with another IPv6 address is the same home.
  for (let i = 0; i < 5; i++) await fresh(`2001:db8:1:2::${i}`).ask('sign-in', { login: 'meera', password: `wrong horse battery ${i}` })
  check('a new IPv6 address does not help', await fresh('2001:db8:1:2::ffff').ask('sign-in', { login: 'meera', password: PASSWORD }), 'locked')
}

async function recovery(): Promise<void> {
  const asha = await account('asha')
  const open = asha.connect(`/ws/${'cd'.repeat(16)}`)
  check('a document is open', await open.opened, 'opened')
  const elsewhere = fresh()
  check('a made-up code', await elsewhere.ask('recover', { login: 'asha', code: 'AAAA-BBBB-CCCC-DDDD', password: 'a new battery horse' }), 'wrong')
  check('a real one', await elsewhere.ask('recover', { login: 'asha', code: asha.codes[0], password: 'a new battery horse' }), 'ok')
  check('does not sign anybody in by itself', await elsewhere.me(), null)
  check('it works once', await elsewhere.ask('recover', { login: 'asha', code: asha.codes[0], password: PASSWORD }), 'wrong')
  check('whoever was signed in is not any more', await asha.me(), null)
  check('and their document has closed', await within(open.closed), 'closed')
  check('the old password is gone', await elsewhere.ask('sign-in', { login: 'asha', password: PASSWORD }), 'wrong')
  check('the new one works', await elsewhere.ask('sign-in', { login: 'asha', password: 'a new battery horse' }), 'ok')
}

async function changes(): Promise<void> {
  const ravi = await account('ravi')
  const phone = fresh()
  await phone.go('/api/sign-in', { method: 'POST', body: JSON.stringify({ login: 'ravi', password: PASSWORD }), headers: { origin: server.site.slice(0, -1), 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1) Version/18.1 Safari/604.1' } })
  const { sessions } = await infoOf(ravi)
  const doc = `/ws/${'ef'.repeat(16)}`
  const stubborn = await phone.stubborn(doc)
  stubborn.send(change('before '))
  check('both devices are listed', sessions.map(({ device, current }) => `${device}${current ? ', this one' : ''}`).join(' | '), 'Safari on iPhone | Unknown device, this one')
  const open = [phone.connect(doc), ravi.connect(doc)] as const
  await Promise.all(open.map(({ opened }) => opened))
  check('ending a session', await ravi.ask('end-session', { id: sessions[0]!.id }), 'ok')
  check('closes its document', await within(open[0].closed), 'closed')
  check('and not the others', await within(open[1].closed, 500), 'nothing happened')
  stubborn.send(change('after '))
  check('and nothing it sends afterwards counts', await textOn(open[1].socket), 'before ')
  stubborn.end()
  open[1].socket.close()
  check('that device is signed out', await phone.me(), null)

  check('a new password needs the old one', await ravi.ask('password', { password: 'a new battery horse' }), 'proof')
  check('the right old one', await ravi.ask('password', { password: 'a new battery horse', current: 'wrong horse battery' }), 'wrong')
  check('then it changes', await ravi.ask('password', { password: 'a new battery horse', current: PASSWORD }), 'ok')
  check('this device stays signed in', (await ravi.me())?.username, 'ravi')
  check('so does the email address', await ravi.ask('email', { email: 'ravi@example.com', current: 'a new battery horse' }), 'ok')
  check('new codes', ((await (await ravi.post('/api/codes', { current: 'a new battery horse' })).json()) as { codes: string[] }).codes.length, 8)
  check('the old ones stop', await fresh().ask('recover', { login: 'ravi', code: ravi.codes[0], password: PASSWORD }), 'wrong')
  await fresh().ask('sign-in', { login: 'ravi', password: 'a new battery horse' })
  await ravi.ask('sign-out-others')
  check('signing out all others', (await infoOf(ravi)).sessions.length, 1)

  check('a new username needs the password too', await ravi.ask('username', { username: 'ravi.k' }), 'proof')
  check('then it changes', await ravi.ask('username', { username: 'ravi.k', current: 'a new battery horse' }), 'ok')
  check('and signs in', await fresh().ask('sign-in', { login: 'ravi.k', password: 'a new battery horse' }), 'ok')
  check('the old one does not', await fresh().ask('sign-in', { login: 'ravi', password: 'a new battery horse' }), 'wrong')
  check('nor can it be taken back by asking', await fresh().ask('username', { username: 'ravi' }), 'signed-out')
}

/** One after the other: the stand-in for Google signs in one person at a time. */
async function withGoogle(): Promise<void> {
  const browser = fresh()
  await browser.post('/api/guest', { name: 'Visitor' })
  const guest = await browser.me()
  google.next = { sub: '1', name: 'Diya', email: 'Diya@example.com' }
  check('Google returns to the document, and says the account is new', await browser.google({ to: PLACE }), `/?sign-in=new#${PLACE}`)
  const diya = await browser.me()
  check('as the Google account', `${diya?.name} ${diya?.email} ${diya?.guest} ${diya?.was === guest?.id}`, 'Diya diya@example.com false true')
  google.next = { ...google.next, email: 'new@example.com' }
  const again = fresh()
  await again.google()
  check('a changed address is the same person', (await again.me())?.id, diya?.id)
  check('it never leads to another site', await fresh().google({ to: 'https://evil.example' }), '/?sign-in=done')

  const failed = `/?sign-in=failed#${PLACE}`
  const thief = fresh()
  check('a wrong state is refused', await thief.google({ to: PLACE, change: (back) => back.replace(/state=[^&]*/, 'state=wrong') }), failed)
  let used = ''
  await fresh().google({ change: (back) => (used = back) })
  check('an answer meant for another browser is refused', await thief.google({ to: PLACE, change: () => used }), failed)
  const code = new URL(used).searchParams.get('code')!
  check('a used code is refused', await thief.google({ to: PLACE, change: (back) => back.replace(/code=[^&]*/, `code=${code}`) }), failed)
  for (const [what, spoil] of Object.entries({ nonce: { nonce: 'x' }, audience: { aud: 'other' }, issuer: { iss: 'https://evil.example' }, 'old token': { exp: 5 }, 'unchecked email': { email_verified: false } })) {
    google.spoil = spoil
    check(`a wrong ${what} is refused`, await thief.google({ to: PLACE }), failed)
  }
  google.spoil = {}
  check('and none of them signed anyone in', await thief.me(), null)

  // Somebody made an account with an address that is not theirs, before its owner came.
  const squatter = await account('squatter', 'kabir@example.com')
  google.next = { sub: '2', name: 'Kabir', email: 'kabir@example.com' }
  const kabir = fresh()
  check('the same address is asked about first', await kabir.google(), '/?sign-in=join')
  check('nobody is signed in yet', await kabir.me(), null)
  check('the page can say which account', JSON.stringify(await kabir.read<JoinInfo>('join')), '{"username":"squatter","email":"kabir@example.com"}')
  check('other browsers learn nothing', await fresh().read('join'), null)
  check('"Not mine"', await kabir.ask('google-join', { apart: true }), 'ok')
  check('is an account of its own', `${(await kabir.me())?.name} ${(await kabir.me())?.id === (await squatter.me())?.id}`, 'Kabir false')
  check('and the first one lost the address', (await infoOf(squatter)).email, null)

  const zoya = await account('zoya', 'zoya@example.com')
  google.next = { sub: '3', name: 'Zoya K', email: 'zoya@example.com' }
  const elsewhere = fresh()
  await elsewhere.google()
  check('joining needs the password', await elsewhere.ask('google-join', { password: 'wrong horse battery' }), 'wrong')
  check('and then', await elsewhere.ask('google-join', { password: PASSWORD }), 'ok')
  check('it is one account', (await elsewhere.me())?.id, (await zoya.me())?.id)

  // Adding Google to an account that is signed in.
  const omar = await account('omar')
  google.next = { sub: '4', name: 'Omar', email: 'omar@example.com' }
  check('adding Google needs the password', await omar.ask('google-link'), 'proof')
  const { url } = (await (await omar.post('/api/google-link', { current: PASSWORD, to: PLACE })).json()) as { url: string }
  check('and comes back to the document', await omar.google({ url }), `/?sign-in=linked#${PLACE}`)
  check('now it is linked', (await infoOf(omar)).google, 'omar@example.com')
  check('Google then signs in to it', await fresh().google(), '/?sign-in=done')
  check('it can be taken away', await omar.ask('google-unlink', { current: PASSWORD }), 'ok')

  // Someone at an unlocked computer, without the password, makes up the cookie that says it was proven.
  google.next = { sub: '5', name: 'Mallory', email: 'mallory@example.com' }
  await omar.go('/auth/google')
  const flow = JSON.parse(Buffer.from(omar.cookies.get('flow')!, 'base64url').toString()) as object
  omar.cookies.set('flow', Buffer.from(JSON.stringify({ ...flow, ticket: 'made-up' })).toString('base64url'))
  const { state, nonce } = flow as { state: string; nonce: string }
  const start = new URL((await fresh().go('/auth/google')).headers.get('location')!)
  start.searchParams.set('state', state)
  start.searchParams.set('nonce', nonce)
  check('a made-up proof adds nothing', `${await omar.google({ url: start.href })} ${(await infoOf(omar)).google}`.includes('linked'), false)
  check('the account is as it was', (await infoOf(omar)).google, null)
  const only = fresh()
  google.next = { sub: '6', name: 'Lena', email: 'lena@example.com' }
  await only.google()
  check('the last way in stays', await only.ask('google-unlink'), 'last-way')
  check('a username without a password, right after Google', await only.ask('username', { username: 'Lena_G' }), 'ok')
  check('is theirs', (await only.me())?.username, 'lena_g')
  check('a first password, right after Google', await only.ask('password', { password: PASSWORD }), 'ok')
  check('signs in with that username', await fresh().ask('sign-in', { login: 'lena_g', password: PASSWORD }), 'ok')
}

async function newPeople(): Promise<void> {
  const crowd = '198.51.100.99'
  await Promise.all(Array.from({ length: 59 }, (_, i) => fresh(crowd).post('/api/guest', { name: `Person ${i}` })))
  check('the sixtieth from one network', await fresh(crowd).ask('sign-up', { username: 'last-one', password: PASSWORD }), 'ok')
  check('then no more guests', await fresh(crowd).ask('guest', { name: 'Extra' }), 'many')
  check('nor accounts', await fresh(crowd).ask('sign-up', { username: 'one-more', password: PASSWORD }), 'many')
  check('others are not affected', await fresh().ask('guest', { name: 'Neighbour' }), 'ok')
}

try {
  await Promise.all([google.start(), server.start()])
  await Promise.all([requests(), passwords(), recovery(), changes(), withGoogle(), newPeople()])
} catch (error) {
  check('no errors', error instanceof Error ? error.stack : error, 'none')
  console.log(server.output.slice(-1500))
}
google.stop()
checks.finish()
