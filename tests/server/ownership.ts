// What only the owner of a document can do, tested against the server itself: having it to themselves, giving it
// away, deleting it and bringing it back, and the log of all that.
import type { Ask, FromServer, Happening } from '../../core/room-messages.ts'
import { checkGrant, createKey, createOwnerKey, exportPrivate, type Signer } from '../../core/owner.ts'
import { OwnerPolicy } from '../../core/policy.ts'
import { MAIN } from '../../core/branches.ts'
import { Checks, LocalServer, until } from './local.ts'
import { Browser, PASSWORD } from './browser.ts'
import { visitors, type Joined } from './visitor.ts'

const server = new LocalServer(8837, undefined, { ERASE_AFTER: '3000' })
const checks = new Checks()
const check = checks.check.bind(checks)
const roleOf = (person: Joined) => person.got.state?.you.role
const is = (person: Joined, role: string) => until(`${person.name} to be ${role}, not ${roleOf(person)}`, () => roleOf(person) === role)

const pause = (ms = 300) => new Promise((r) => setTimeout(r, ms))
const grantOf = async (person: Joined, docId: string): Promise<Signer | null> => {
  const device = await createKey()
  const answer = JSON.parse(await person.ask({ ask: 'key', pub: device.pub })) as { grant: Signer['grant'] } | null
  return answer?.grant ? { ...device, docId, grant: answer.grant } : null
}

/** The owner gives the document to somebody else, and the first key loses its power. */
async function transfer(server: LocalServer): Promise<void> {
  const key = await createOwnerKey()
  const { docId } = key
  const { join, member, guest, showKey, claim, give, idOf } = visitors(server, key)
  const [owner, ravi, meera, asha] = [join(await member('Praveen'), 'Praveen'), join(await member('Ravi'), 'Ravi'), join(await member('Meera'), 'Meera'), join(await guest('Asha'), 'Asha')]
  await Promise.all([owner, ravi, meera, asha].map((person) => person.ready()))
  await claim(owner)
  await until('everyone to be listed', () => owner.got.state!.people.length === 4)
  owner.text.insert(0, 'boats: 5')
  await Promise.all([ravi, meera, asha].map((person) => person.has('boats: 5')))

  const transferTo = (id: string): Ask => ({ ask: 'transfer', id })
  ravi.sync.ask(transferTo(idOf(owner, 'Ravi')))
  owner.sync.ask(transferTo(idOf(owner, 'Asha')))
  owner.sync.ask({ ask: 'invite', email: 'praveen@example.com', role: 'editor' })
  await until('the invitation', () => owner.got.state!.people.some(({ invited }) => invited))
  owner.sync.ask(transferTo('invite:praveen@example.com'))
  await pause()
  check('nobody can take it, and it cannot go to a guest or to an invitation', owner.got.state!.people.filter(({ role }) => role === 'owner').map(({ name }) => name).join(), 'Praveen')

  owner.sync.ask(transferTo(idOf(owner, 'Ravi')))
  await Promise.all([is(ravi, 'owner'), is(owner, 'coowner')])
  await until('everyone to hear of it', () => asha.got.state!.owner?.name === 'Ravi')
  check('there is one owner, and the one before is a co-owner', ravi.got.state!.people.filter(({ role }) => role === 'owner' || role === 'coowner').map(({ name, role }) => `${name} ${role}`).sort().join(), 'Praveen coowner,Ravi owner')
  check('pages are told that the first key counts no more', String(owner.got.state!.keyRetired), 'true')
  const [last] = (JSON.parse(await ravi.ask({ ask: 'activity' })) as { activity: Happening[] }).activity
  check('the log says who gave it to whom', `${last!.by} ${last!.deed.did} ${'who' in last!.deed ? last!.deed.who : ''}`, 'Praveen transfer Ravi')

  // The first key again, in the hands of the former owner and of somebody who found the file.
  for (const person of [owner, meera]) await showKey(person)
  await pause()
  check('the first key takes nothing back', `${roleOf(owner)} ${roleOf(meera)} ${roleOf(ravi)}`, 'coowner editor owner')

  // The new owner settles with a grant that everyone can check.
  const signer = await grantOf(ravi, docId)
  check('the new owner can settle clashes, on any device', signer && (await checkGrant(docId, signer.pub, signer.grant!)), true)
  const clash = async (digit: RegExp) => {
    const at = ravi.text.toString().search(digit)
    asha.sync.disconnect()
    for (const [person, to] of [[asha, '1'], [ravi, '2']] as const) {
      person.doc.transact(() => {
        person.text.delete(at, 1)
        person.text.insert(at, to)
      })
      person.recorder.closeNote()
    }
    await pause(200)
    asha.sync.connect()
    await until('both versions to be everywhere', () => [asha, ravi, meera, owner].every(({ text }) => text.toString() === asha.text.toString() && text.length === 9))
  }
  const settle = async (person: Joined, by: Signer) => {
    const policy = new OwnerPolicy(person.doc, docId)
    await person.recorder.pick(async () => (await policy.clashes())[0], '7', by)
    await pause()
    return (await new OwnerPolicy(asha.doc, docId).clashes()).length
  }
  await clash(/5/)
  check('and does', await settle(ravi, signer!), 0)

  await clash(/7/)
  check('an editor with the first key cannot settle', await settle(meera, key), 1)
  await until('it to be offered instead', () => ravi.got.state!.proposals.length === 1)
  check('it waits for the new owner like any other change that was not allowed', ravi.got.state!.proposals[0]!.name, 'Meera')
  check('but the former owner still can, as a co-owner', await settle(owner, key), 0)
  await give(ravi, 'Praveen', 'viewer')
  await is(owner, 'viewer')
  check('until the new owner takes that away', roleOf(owner), 'viewer')

  // It can go on, and come back.
  await give(ravi, 'Praveen', 'editor')
  ravi.sync.ask(transferTo(idOf(ravi, 'Praveen')))
  await Promise.all([is(owner, 'owner'), is(ravi, 'coowner')])
  check('it can be given back', owner.got.state!.owner?.name, 'Praveen')
  for (const person of [owner, ravi, meera, asha]) person.sync.disconnect()
}

/** The owner deletes a document, brings it back, and deletes it for good. Days are seconds on this server. */
async function deleting(server: LocalServer): Promise<void> {
  const key = await createOwnerKey()
  const { join, member, guest, claim, give } = visitors(server, key)
  const cookies = { owner: await member('Praveen'), ravi: await member('Ravi'), zoya: await member('Zoya'), asha: await guest('Asha') }
  const owner = join(cookies.owner, 'Praveen')
  await owner.ready()
  await claim(owner)
  owner.text.insert(0, 'Boats ahoy\nfive of them')
  const [ravi, zoya, asha] = [join(cookies.ravi, 'Ravi'), join(cookies.zoya, 'Zoya'), join(cookies.asha, 'Asha')]
  await Promise.all([ravi, zoya, asha].map((person) => person.has('Boats ahoy\nfive of them')))
  await give(owner, 'Zoya', 'coowner')
  await is(zoya, 'coowner')

  for (const person of [ravi, zoya]) person.sync.ask({ ask: 'delete', title: 'Boats ahoy' })
  owner.sync.ask({ ask: 'delete', title: 'Boats' })
  await pause()
  check('only the owner deletes, and only by typing the title', `${owner.got.state!.deleted} ${roleOf(ravi)}`, 'null editor')
  const before = Date.now()
  owner.sync.ask({ ask: 'delete', title: ' boats AHOY ' })
  await Promise.all([is(ravi, 'gone'), is(zoya, 'gone'), is(asha, 'gone')])
  check('then nobody else can open it, not even a co-owner', roleOf(zoya), 'gone')
  check('the owner is told when it will be erased', (owner.got.state!.deleted ?? 0) > before, true)
  const seen = ravi.got.content
  const ownerTyping = join(cookies.owner, 'Praveen')
  await ownerTyping.has('Boats ahoy\nfive of them')
  ravi.text.insert(0, 'late ')
  ownerTyping.text.insert(0, 'mine ')
  await pause(600)
  check('nothing reaches those who could read it', ravi.got.content - seen, 0)
  check('and nobody can change it, nor are their changes kept for later', owner.got.state!.proposals.length, 0)
  ravi.sync.ask({ ask: 'restore' })
  await pause()
  check('only the owner brings it back', roleOf(ravi), 'gone')

  // Their pages still hold what they typed, and would send it once they may edit again, like any change made offline.
  for (const person of [ravi, ownerTyping]) person.sync.disconnect()
  owner.sync.ask({ ask: 'restore' })
  await is(asha, 'editor')
  const fresh = join(await member('Meera'), 'Meera')
  await is(fresh, 'editor')
  await fresh.has('Boats ahoy\nfive of them')
  check('restored, it is as it was before it was deleted', fresh.text.toString(), 'Boats ahoy\nfive of them')
  for (const person of [owner, ravi, zoya, asha, fresh]) person.sync.disconnect()

  // Deleted for good.
  const again = join(cookies.owner, 'Praveen')
  await again.has('Boats ahoy\nfive of them')
  again.sync.ask({ ask: 'delete', title: 'Boats ahoy' })
  await until('it to be deleted', () => !!again.got.state?.deleted)
  await pause(3500) // ERASE_AFTER, and a little more
  again.sync.disconnect()
  const after = join(cookies.owner, 'Praveen')
  await is(after, 'gone')
  await pause(500)
  check('once erased, even the owner gets nothing', `${after.got.content} "${after.text}"`, '0 ""')
  after.sync.ask({ ask: 'restore' })
  const copy = join(cookies.ravi, 'Ravi', MAIN, ravi.doc)
  await is(copy, 'gone')
  await pause(500)
  const reader = join(cookies.owner, 'Praveen')
  await is(reader, 'gone')
  await pause(500)
  check('a copy on a device cannot bring the text back', `${reader.got.content} "${reader.text}" ${roleOf(after)}`, '0 "" gone')
  for (const person of [after, copy, reader]) person.sync.disconnect()
}

/** The owner and co-owners see who changed what about access, in the order it happened. Nobody else does. */
async function activity(server: LocalServer): Promise<void> {
  const key = await createOwnerKey()
  const { join, member, own, give, idOf } = visitors(server, key)
  const before = Date.now()
  const owner = join(await member('Praveen'), 'Praveen')
  await own(owner)
  const logOf = async (person: Joined) => (JSON.parse(await person.ask({ ask: 'activity' })) as Extract<FromServer, { activity: unknown }> | null)?.activity ?? null
  const lines = (log: Happening[] | null) => (log ?? []).toReversed().map(({ by, deed }) => [by, ...Object.values(deed)].join(' ')).join(', ')

  const ravi = join(await member('Ravi'), 'Ravi')
  await is(ravi, 'waiting')
  await until('Ravi to be listed', () => owner.got.state!.people.some(({ name }) => name === 'Ravi'))
  await give(owner, 'Ravi', 'editor')
  await is(ravi, 'editor')
  for (let turn = 0; turn < 2; turn++) owner.sync.ask({ ask: 'access', access: 'view' })
  owner.sync.ask({ ask: 'guests', on: true })
  const zoyaName = `zoya-${Math.random().toString(36).slice(2, 8)}`
  const zoyaCookie = await member('Zoya', zoyaName)
  owner.sync.ask({ ask: 'invite', email: zoyaName, role: 'viewer' })
  await until('the invitation', () => owner.got.state!.people.some(({ invited }) => invited))
  const zoya = join(zoyaCookie, 'Zoya')
  await is(zoya, 'viewer')
  check('the editor does not see the log', await logOf(ravi), null)

  // Ravi loses the right to edit and types anyway. The owner says no.
  ravi.text.insert(0, 'hello')
  await owner.has('hello')
  await give(owner, 'Ravi', 'viewer')
  await is(ravi, 'viewer')
  ravi.text.insert(0, 'late ')
  await until('the offline change', () => owner.got.state!.proposals.length === 1)
  owner.sync.ask({ ask: 'reject', id: idOf(owner, 'Ravi'), size: owner.got.state!.proposals[0]!.size })
  await until('it to be rejected', () => owner.got.state!.proposals.length === 0)
  await give(owner, 'Zoya', 'coowner')
  await is(zoya, 'coowner')
  owner.sync.ask({ ask: 'delete', title: 'hello' })
  await until('it to be deleted', () => !!owner.got.state!.deleted)
  owner.sync.ask({ ask: 'restore' })
  await until('it to be back', () => owner.got.state!.deleted === null)

  const log = await logOf(owner)
  check('the log says what happened, once each, oldest last', lines(log), [
    'Praveen claim', 'Praveen role Ravi editor', 'Praveen access view', 'Praveen guests true', `Praveen invite ${zoyaName} viewer`, 'Zoya joined Zoya',
    'Praveen role Ravi viewer', 'Praveen reject Ravi main', 'Praveen role Zoya coowner', 'Praveen delete', 'Praveen restore',
  ].join(', '))
  check('each line has the time it was written, only to be shown', log!.every(({ at }) => at >= before && at <= Date.now()), true)
  check('a co-owner sees the same', lines(await logOf(zoya)), lines(log))
  check('a viewer does not', await logOf(ravi), null)
  for (const person of [owner, ravi, zoya]) person.sync.disconnect()
}

/** An invitation by username stays with the account it was made for after a rename, and the old name stays reserved. */
async function renamed(server: LocalServer): Promise<void> {
  const key = await createOwnerKey()
  const { join, member, own } = visitors(server, key)
  const owner = join(await member('Praveen'), 'Praveen')
  await own(owner)
  const id = Math.random().toString(36).slice(2, 8)
  const account = async (username: string, name: string) => {
    const browser = new Browser(server.site)
    if ((await browser.ask('sign-up', { username, password: PASSWORD })) !== 'ok') throw new Error(`no account ${username}`)
    await browser.ask('name', { name })
    return browser
  }
  const ravi = await account(`ravi-${id}`, 'Ravi')
  owner.sync.ask({ ask: 'invite', email: `RAVI-${id}`, role: 'editor' })
  await until('the invitation', () => owner.got.state!.people.some(({ invited }) => invited))
  check('it shows what the owner typed', owner.got.state!.people.filter(({ invited }) => invited).map(({ name }) => name).join(), `ravi-${id}`)
  check('Ravi changes his username', await ravi.ask('username', { username: `ravi2-${id}`, current: PASSWORD }), 'ok')
  check('nobody else can take the old name', await new Browser(server.site).ask('sign-up', { username: `ravi-${id}`, password: PASSWORD }), 'taken')
  const meena = join((await account(`meena-${id}`, 'Meena')).header, 'Meena')
  await is(meena, 'waiting')
  check('somebody else gets nothing', `${roleOf(meena)} ${meena.got.content}`, 'waiting 0')
  const real = join(ravi.header, 'Ravi')
  await is(real, 'editor')
  check('the account it was made for does', roleOf(real), 'editor')
  owner.sync.ask({ ask: 'invite', email: `ravi2-${id}`, role: 'viewer' })
  await is(real, 'viewer')
  check('inviting someone who is here changes their role at once', owner.got.state!.people.filter(({ invited }) => invited).length, 0)
  for (const person of [owner, meena, real]) person.sync.disconnect()
}

/** Documents from before the accounts were written again. */
async function oldDocuments(): Promise<void> {
  const [owned, never, room] = [await createOwnerKey(), await createOwnerKey(), await createKey()]
  const server = new LocalServer(8838, 'tests/server/old-room.ts', {
    OLD_OWNED: owned.docId, OLD_KEY: owned.pub, OLD_ROOM_KEY: btoa(JSON.stringify({ priv: await exportPrivate(room.priv), pub: room.pub })),
  })
  await server.start()
  try {
    const { join, member, guest, own } = visitors(server, owned)
    const [praveenCookie, guestCookie] = [await member('Praveen'), await guest('Asha')]
    const praveen = join(praveenCookie, 'Praveen')
    const asha = join(guestCookie, 'Asha')
    await Promise.all([is(praveen, 'waiting'), is(asha, 'waiting')])
    check('an old document with an owner is closed to everyone', `${asha.got.content} ${praveen.got.content}`, '0 0')
    await own(praveen)
    praveen.text.insert(0, 'mine')
    await is(asha, 'guest-refused')
    check('until the owner shows the key', praveen.got.state!.owner?.name, 'Praveen')
    check('the room kept its key', praveen.got.state!.roomKey, room.pub)

    const other = visitors(server, never)
    const [one, two] = [other.join(guestCookie, 'Asha'), other.join(await guest('Ravi'), 'Ravi')]
    await Promise.all([is(one, 'editor'), is(two, 'editor')])
    one.text.insert(0, 'open')
    await two.has('open')
    check('one that never had an owner stays open', two.text.toString(), 'open')
    for (const person of [praveen, asha, one, two]) person.sync.disconnect()
  } finally {
    server.stop()
  }
}

try {
  await server.start()
  await Promise.all([oldDocuments(), transfer(server), deleting(server), activity(server), renamed(server)])
} catch (error) {
  check('no errors', error instanceof Error ? error.stack : error, 'none')
  console.log(server.output.slice(-1000))
}
checks.finish()
