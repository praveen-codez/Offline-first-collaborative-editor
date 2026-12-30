// Roles and offline changes, tested against the server itself, so a changed page could do no better.
import * as Y from 'yjs'
import { createDoc, notesOf, textOf, type Grant } from '../../core/doc.ts'
import { checkGrant, createKey, createOwnerKey, signClaim, type Owner } from '../../core/owner.ts'
import { OwnerPolicy } from '../../core/policy.ts'
import { MessageType } from '../../core/protocol.ts'
import { Recorder } from '../../core/recorder.ts'
import type { Ask, FromServer, RoomState } from '../../core/room-messages.ts'
import { PresenceClient } from '../../web/presence.ts'
import { SyncClient, type SyncStatus } from '../../web/sync.ts'
import { Browser, PASSWORD } from './browser.ts'
import { StandInGoogle } from './google.ts'
import { Checks, LocalServer, until } from './local.ts'

const google = new StandInGoogle(8821)
const server = new LocalServer(8811, undefined, google.settings)
const plain = new LocalServer(8812) // without Google sign-in
const checks = new Checks()
const check = checks.check.bind(checks)

const guest = async (name: string, site = server.site): Promise<Browser> => {
  const browser = new Browser(site)
  await browser.post('/api/guest', { name })
  return browser
}
const member = async (sub: string, name: string): Promise<Browser> => {
  const browser = new Browser(server.site)
  google.next = { sub, name, email: `${name.toLowerCase()}@example.com` }
  await browser.google()
  return browser
}
/** Someone with a password, on the server without Google. */
const signedUp = async (name: string): Promise<Browser> => {
  const browser = new Browser(plain.site)
  await browser.post('/api/sign-up', { username: name.toLowerCase(), password: PASSWORD })
  await browser.post('/api/name', { name })
  return browser
}

/** A person with a document open, without any of the page's own rules: they always try to write. */
function join(browser: Browser | null, docId: string, name: string, doc = createDoc(), at = server) {
  const recorder = new Recorder(doc, { author: name, docId })
  const presence = new PresenceClient(doc, name)
  const got = { state: null as RoomState | null, grant: null as Grant | null, proposal: null as Uint8Array | null, noAccount: '', status: 'offline' as SyncStatus, frames: [] as number[] }
  class Socket extends WebSocket {
    constructor(url: string) {
      super(url, { headers: { cookie: browser?.header ?? '' } } as never)
      this.addEventListener('message', ({ data }) => got.frames.push(new Uint8Array(data as ArrayBuffer)[0]!))
    }
  }
  const sync: SyncClient = new SyncClient(doc, recorder, at.socketUrl(docId), {
    Socket: Socket as unknown as new (url: string) => WebSocket,
    presence,
    pause: 50,
    onStatus: (now) => (got.status = now),
    onProposal: (change) => (got.proposal = change),
    onServer: (message: FromServer) => {
      if ('grant' in message) got.grant = message.grant
      else if ('noAccount' in message) got.noAccount = message.noAccount
      else if ('state' in message) {
        got.state = message.state
        sync.setHeld(!['owner', 'coowner', 'editor', 'viewer'].includes(message.state.you.role))
      }
    },
  })
  sync.connect()
  return {
    name, doc, sync, got, recorder, presence, text: textOf(doc),
    ask: (ask: Ask) => sync.ask(ask),
    is: (role: string) => until(`${name} to be ${role}`, () => got.state?.you.role === role),
    review: (review: string | null) => until(`${name}'s review to be ${review}`, () => got.state?.you.review === review),
    has: (text: string) => until(`${name} to have "${text}", not "${textOf(doc)}"`, () => textOf(doc).toString() === text),
    settled: () => until(`${name} to be settled`, () => got.status === 'saved' || got.status === 'held'),
  }
}
type Joined = ReturnType<typeof join>
const claim = async (person: Joined, owner: Owner) => {
  await until('the room', () => !!person.got.state)
  const { you, roomKey } = person.got.state!
  person.ask({ ask: 'claim', pub: owner.pub, ...(await signClaim(owner, you.id!, roomKey)) })
}
const idOf = (owner: Joined, name: string) => owner.got.state!.people.find((person) => person.name === name)?.id ?? ''
const pause = (ms = 400) => new Promise((r) => setTimeout(r, ms))
/** What the server holds, read by the owner. */
const role = async (owner: Joined, name: string, given: 'coowner' | 'editor' | 'viewer' | 'blocked' | null) => {
  owner.ask({ ask: 'role', id: idOf(owner, name), role: given })
  await pause(150)
}

async function roles(): Promise<void> {
  const key = await createOwnerKey()
  const { docId } = key
  const [ownerBrowser, raviBrowser, ashaBrowser] = [await member('10', 'Praveen'), await member('11', 'Ravi'), await guest('Asha')]
  const owner = join(ownerBrowser, docId, 'Praveen')
  const asha = join(ashaBrowser, docId, 'Asha')
  await asha.is('editor') // nobody owns it yet
  await claim(asha, key)
  await claim(owner, { ...(await createOwnerKey()), docId })
  await pause()
  check('neither a guest nor someone with another key can claim a document', `${asha.got.state?.owner} ${owner.got.state?.owner}`, 'null null')
  await claim(owner, key)
  await owner.is('owner')
  await asha.is('guest-refused')
  check('once it has an owner, a document is private', `${owner.got.state!.access} ${owner.got.state!.guests}`, 'ask false')
  owner.text.insert(0, 'boats: 5')
  owner.recorder.closeNote()
  await owner.settled()
  await pause()
  check('and what the owner types reaches nobody', asha.text.toString(), '')
  owner.ask({ ask: 'access', access: 'edit' })
  owner.ask({ ask: 'guests', on: true })
  await asha.has('boats: 5')
  const ravi = join(raviBrowser, docId, 'Ravi')
  await ravi.has('boats: 5')
  await until('the owner to be shown', () => !!ravi.got.state?.owner && !!asha.got.state?.owner)
  check('people who signed in see the owner\'s email, guests only the name', JSON.stringify([ravi.got.state!.owner, asha.got.state!.owner]), '[{"name":"Praveen","email":"praveen@example.com","username":null},{"name":"Praveen","email":null,"username":null}]')
  check('only the owner gets the list of people', `${owner.got.state!.people.length} ${ravi.got.state!.people.length} ${asha.got.state!.people.length}`, '3 0 0')

  // Everyone but the owner asks for more than they may.
  for (const person of [ravi, asha]) {
    person.ask({ ask: 'access', access: 'invited' })
    person.ask({ ask: 'guests', on: false })
    person.ask({ ask: 'role', id: person.got.state!.you.id!, role: 'coowner' })
    person.ask({ ask: 'invite', email: 'x@example.com', role: 'coowner' })
    person.ask({ ask: 'key', pub: (await createKey()).pub })
  }
  await pause()
  check('others cannot change roles or rules, or get a grant', `${ravi.got.state!.you.role} ${asha.got.state!.you.role} ${owner.got.state!.access} ${owner.got.state!.people.length} ${ravi.got.grant}`, 'editor editor edit 3 null')
  await role(owner, 'Praveen', 'blocked')
  check('the owner cannot be removed', owner.got.state!.you.role, 'owner')

  // A viewer who never could edit: their changes go nowhere.
  owner.ask({ ask: 'access', access: 'view' })
  owner.ask({ ask: 'guests', on: true })
  const meera = join(await guest('Meera'), docId, 'Meera')
  await meera.is('viewer')
  await meera.has('boats: 5')
  meera.text.insert(0, 'HACK ')
  await pause()
  check('a viewer cannot write', owner.text.toString(), 'boats: 5')
  check('and is not offered to the owner either', owner.got.state!.proposals.length, 0)
  meera.sync.disconnect()

  // Presence from a viewer has no letters in it.
  await asha.is('viewer')
  asha.presence.select({ anchor: 0, head: 0 })
  asha.text.insert(0, 'draw')
  await pause(150)
  const drawn = [...owner.presence.others.values()].find(({ name }) => name === 'Asha')
  check('a viewer cannot draw letters into the text of others', JSON.stringify(drawn?.added), '[]')
  check('those letters did not arrive', owner.text.toString(), 'boats: 5')

  // Blocked: nothing arrives any more, at once.
  await role(owner, 'Ravi', 'blocked')
  await ravi.is('blocked')
  const before = ravi.got.frames.filter((type) => type !== MessageType.control).length
  owner.text.insert(8, ' and 2 oars')
  owner.presence.select({ anchor: 3, head: 3 })
  await pause()
  check('a blocked person hears nothing', ravi.got.frames.filter((type) => type !== MessageType.control).length - before, 0)
  check('not even who is here', ravi.got.state!.here.length, 0)
  const fresh = join(raviBrowser, docId, 'Ravi')
  await fresh.is('blocked')
  await pause()
  check('nor when they open it again', `${fresh.text} ${fresh.got.frames.includes(MessageType.missing)}`, ' false')
  fresh.sync.disconnect()
  await role(owner, 'Ravi', 'viewer')
  await ravi.has('boats: 5 and 2 oars')
  check('let back in, the open page fetches the text', ravi.got.state!.you.role, 'viewer')

  // Waiting, guests off, and invitations.
  owner.ask({ ask: 'access', access: 'ask' })
  owner.ask({ ask: 'guests', on: false })
  const [waiting, refused] = [join(await member('12', 'Diya'), docId, 'Diya'), join(await guest('Kabir'), docId, 'Kabir')]
  await waiting.is('waiting')
  await refused.is('guest-refused')
  check('someone waiting sees no text and no people', `${waiting.text} ${waiting.got.state!.here.length}`, ' 0')
  await until('Diya to be listed', () => !!idOf(owner, 'Diya'))
  await role(owner, 'Diya', 'editor')
  await waiting.has('boats: 5 and 2 oars')
  owner.ask({ ask: 'access', access: 'invited' })
  owner.ask({ ask: 'guests', on: false })
  owner.ask({ ask: 'invite', email: 'Zoya@Example.com', role: 'editor' })
  const [zoya, stranger] = [join(await member('13', 'Zoya'), docId, 'Zoya'), join(await member('14', 'Omar'), docId, 'Omar')]
  await zoya.is('editor')
  await stranger.is('uninvited')
  check('an invitation is used up by its owner', owner.got.state!.people.filter(({ invited }) => invited).length, 0)
  const anonymous = join(null, docId, 'Nobody')
  await anonymous.is('guest-refused')
  check('a connection that does not say who it is gets nothing', anonymous.text.toString(), '')
  const pretender = new Browser(server.site)
  const spoofed = new WebSocket(server.socketUrl(docId), { headers: { cookie: pretender.header, 'x-visitor': encodeURIComponent(JSON.stringify({ docId, user: await ownerBrowser.me(), google: true })) } } as never)
  spoofed.binaryType = 'arraybuffer'
  const reply = await new Promise<RoomState>((resolve) => {
    spoofed.onopen = () => spoofed.send(new Uint8Array([1, 0, 0, 0, 0, 0]))
    spoofed.onmessage = ({ data }) => resolve((JSON.parse(new TextDecoder().decode(new Uint8Array(data as ArrayBuffer).slice(5))) as { state: RoomState }).state)
  })
  check('nobody can say they are someone else', reply.you.role, 'guest-refused')
  spoofed.close()

  // A guest who was blocked cannot get out of it by signing in, in the same browser.
  owner.ask({ ask: 'access', access: 'edit' })
  owner.ask({ ask: 'guests', on: true })
  const devBrowser = await guest('Dev')
  const dev = join(devBrowser, docId, 'Dev')
  await dev.is('editor')
  await role(owner, 'Dev', 'blocked')
  dev.sync.disconnect()
  google.next = { sub: '15', name: 'Dev', email: 'dev@example.com' }
  await devBrowser.google()
  const devAgain = join(devBrowser, docId, 'Dev')
  await devAgain.is('blocked')
  check('signing in keeps what the guest had', devAgain.got.state!.you.role, 'blocked')

  // Co-owners settle clashes with their own device's key.
  await role(owner, 'Zoya', 'coowner')
  await zoya.is('coowner')
  const device = await createKey()
  zoya.ask({ ask: 'key', pub: device.pub })
  await until('the grant', () => !!zoya.got.grant)
  const grant = zoya.got.grant!
  check('a co-owner gets a grant anyone can check', await checkGrant(docId, device.pub, grant), true)
  const signer = { ...device, docId, grant }
  await waiting.settled()
  await clash(waiting, owner)
  const policy = new OwnerPolicy(zoya.doc, docId)
  await until('the clash to reach Zoya', () => zoya.text.toString() === owner.text.toString() && !/5/.test(zoya.text.toString()))
  check('there is a clash', (await policy.clashes()).length, 1)
  await zoya.recorder.pick(async () => (await policy.clashes())[0], '6', signer)
  await until('the pick to arrive', () => owner.text.toString() === zoya.text.toString() && [...notesOf(owner.doc).values()].some((note) => note.grant))
  check('and settles it for everyone', (await new OwnerPolicy(owner.doc, docId).clashes()).length, 0)

  // Once no longer a co-owner, the old grant is refused by the server, even with the right to edit.
  await role(owner, 'Zoya', 'editor')
  await zoya.is('editor')
  await clash(waiting, owner)
  await until('the clash to reach Zoya', () => zoya.text.toString() === owner.text.toString())
  const textBefore = owner.text.toString()
  await zoya.recorder.pick(async () => (await policy.clashes())[0], '9', signer)
  await zoya.review('pending')
  await pause()
  check('a former co-owner cannot settle with an old grant', `${owner.text.toString() === textBefore} ${owner.got.state!.proposals.some(({ name }) => name === 'Zoya')}`, 'true true')
  for (const person of [owner, asha, ravi, waiting, refused, zoya, stranger, anonymous, devAgain]) person.sync.disconnect()
}

/** Two people change the same digit while the first is offline. */
async function clash(away: Joined, here: Joined): Promise<void> {
  const at = here.text.toString().search(/\d/)
  await until('both to have the same text', () => away.text.toString() === here.text.toString())
  away.sync.disconnect()
  for (const [person, digit] of [[away, '6'], [here, '7']] as const) {
    person.doc.transact(() => {
      person.text.delete(at, 1)
      person.text.insert(at, digit)
    })
    person.recorder.closeNote()
  }
  await pause(200)
  away.sync.connect()
  await until('both to have both versions', () => away.text.toString() === here.text.toString() && away.got.status === 'saved')
}

async function offlineChanges(): Promise<void> {
  const key = await createOwnerKey()
  const { docId } = key
  const { site } = plain
  const people = [await signedUp('Praveen'), await guest('Asha', site), await guest('Ravi', site)] as const
  const owner = join(people[0], docId, 'Praveen', undefined, plain)
  await claim(owner, key)
  await owner.is('owner')
  check('without the Google settings there is no way to Google', (await fetch(`${site}auth/google`)).status, 404)
  check('without Google, an account with a password can own a document', JSON.stringify(owner.got.state!.owner), '{"name":"Praveen","email":null,"username":"praveen"}')
  owner.ask({ ask: 'access', access: 'edit' })
  owner.ask({ ask: 'guests', on: true })
  owner.text.insert(0, 'boats')
  const [asha, ravi] = [join(people[1], docId, 'Asha', undefined, plain), join(people[2], docId, 'Ravi', undefined, plain)]
  await Promise.all([asha.has('boats'), ravi.has('boats'), asha.is('editor'), ravi.is('editor')])
  for (const person of [asha, ravi]) person.sync.disconnect()
  await role(owner, 'Asha', 'viewer')
  await role(owner, 'Ravi', 'blocked')
  asha.text.insert(5, ' and oars')
  ravi.text.insert(0, 'red ')
  for (const person of [asha, ravi]) person.sync.connect()
  await Promise.all([asha.review('pending'), ravi.review('pending')])
  await until('both proposals', () => owner.got.state!.proposals.length === 2)
  check('changes made after losing access are not in the document', owner.text.toString(), 'boats')
  const find = (name: string) => owner.got.state!.proposals.find((proposal) => proposal.name === name)!

  asha.ask({ ask: 'accept', id: find('Asha').id, size: find('Asha').size })
  asha.ask({ ask: 'look', id: find('Ravi').id })
  asha.ask({ ask: 'seen' })
  await pause()
  check('nobody can accept their own, look at others\', or make it go away', `${owner.text} ${asha.got.proposal} ${asha.got.state!.you.review}`, 'boats null pending')

  // More arrives while the owner is looking, so their answer is about something they have not seen.
  const seen = find('Asha')
  owner.ask({ ask: 'look', id: seen.id })
  await until('the proposal', () => !!owner.got.proposal)
  asha.sync.disconnect()
  asha.text.insert(asha.text.length, ' too')
  asha.sync.connect()
  await until('it to grow', () => find('Asha').size > seen.size)
  owner.ask({ ask: 'accept', id: seen.id, size: seen.size })
  await pause()
  check('accepting what has changed since does nothing', owner.text.toString(), 'boats')

  // It all survives a restart of the server.
  for (const person of [owner, asha, ravi]) person.sync.disconnect()
  plain.stop()
  await plain.start()
  for (const person of [owner, asha, ravi]) person.sync.connect()
  await until('the proposals after the restart', () => owner.got.status === 'saved' && owner.got.state!.proposals.length === 2)
  check('roles survive a restart', `${owner.got.state!.you.role} ${asha.got.state!.you.role} ${ravi.got.state!.you.role}`, 'owner viewer blocked')

  owner.ask({ ask: 'accept', id: find('Asha').id, size: find('Asha').size })
  await owner.has('boats and oars too')
  check('accepted text keeps its author', [...notesOf(owner.doc).values()].map(({ author }) => author).includes('Asha'), true)
  await asha.review('accepted')
  asha.ask({ ask: 'seen' })
  await asha.review(null)

  owner.ask({ ask: 'reject', id: find('Ravi').id, size: find('Ravi').size })
  await ravi.review('rejected')
  await role(owner, 'Ravi', 'editor')
  await ravi.is('editor')
  await pause()
  check('rejected text does not slip in when they may edit again', owner.text.toString(), 'boats and oars too')
  ravi.sync.disconnect()
  await pause(100)
  // Their page deletes its copy, then says so.
  const raviAgain = join(people[2], docId, 'Ravi', createDoc(), plain)
  await raviAgain.has('boats and oars too')
  raviAgain.ask({ ask: 'seen' })
  await raviAgain.review(null)
  raviAgain.text.insert(0, 'our ')
  await owner.has('our boats and oars too')
  check('after starting again they can edit', owner.text.toString(), 'our boats and oars too')

  // Someone online when their role changes: what was on its way is kept for the owner too.
  asha.sync.disconnect()
  await role(owner, 'Asha', 'editor')
  const ashaAgain = join(people[1], docId, 'Asha', createDoc(), plain)
  await ashaAgain.is('editor')
  await ashaAgain.has('our boats and oars too')
  owner.ask({ ask: 'role', id: idOf(owner, 'Asha'), role: 'viewer' })
  ashaAgain.text.insert(0, 'All ')
  await ashaAgain.review('pending')
  await until('the owner to hear of it', () => owner.got.state!.proposals.length === 1)
  check('a change in flight is offered, not dropped', owner.text.toString(), 'our boats and oars too')
  const trial = createDoc()
  Y.applyUpdate(trial, Y.encodeStateAsUpdate(owner.doc))
  owner.got.proposal = null
  owner.ask({ ask: 'look', id: find('Asha').id })
  await until('the proposal', () => !!owner.got.proposal)
  Y.applyUpdate(trial, owner.got.proposal!)
  check('and holds exactly what they typed', textOf(trial).toString(), 'All our boats and oars too')
  for (const person of [owner, ashaAgain, raviAgain]) person.sync.disconnect()
}

async function usernames(): Promise<void> {
  const key = await createOwnerKey()
  const owner = join(await member('90', 'Olga'), key.docId, 'Olga')
  await claim(owner, key)
  await owner.is('owner')
  owner.ask({ ask: 'access', access: 'invited' })
  owner.ask({ ask: 'guests', on: true })
  owner.ask({ ask: 'invite', email: 'Meena', role: 'editor' })
  await until('to hear there is no such account', () => owner.got.noAccount === 'meena')
  const meena = new Browser(server.site)
  await meena.post('/api/sign-up', { username: 'meena', password: PASSWORD })
  const early = join(meena, key.docId, 'meena')
  await early.is('uninvited')
  check('a username nobody had was not kept as an invitation', early.got.state!.you.role, 'uninvited')
  owner.ask({ ask: 'invite', email: 'meena', role: 'editor' })
  await early.is('editor')
  check('an account can be invited by its username', early.got.state!.you.role, 'editor')
  const kiran = new Browser(server.site)
  await kiran.post('/api/sign-up', { username: 'kiran', password: PASSWORD })
  owner.ask({ ask: 'invite', email: 'kiran', role: 'viewer' })
  await until('the invitation', () => owner.got.state!.people.some((person) => person.invited))
  const later = join(kiran, key.docId, 'kiran')
  await later.is('viewer')
  check('an invitation waits for them', later.got.state!.you.role, 'viewer')
  for (const person of [owner, early, later]) person.sync.disconnect()
}

try {
  await Promise.all([google.start(), server.start(), plain.start()])
  await Promise.all([roles(), offlineChanges()])
  await usernames() // after them: they share the stand-in for Google
} catch (error) {
  check('no errors', error instanceof Error ? error.stack : error, 'none')
  console.log(server.output.slice(-1200), plain.output.slice(-1200))
}
google.stop()
checks.finish()
