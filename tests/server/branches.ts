// Branches, tested against the server itself: who may do what, that nothing leaks between branches or to people
// who may not read, refused changes, and restarts.
import * as Y from 'yjs'
import { MAIN, type BranchId } from '../../core/branches.ts'
import { createDoc, notesOf, textOf } from '../../core/doc.ts'
import { createOwnerKey, signClaim } from '../../core/owner.ts'
import { OwnerPolicy } from '../../core/policy.ts'
import { MessageType } from '../../core/protocol.ts'
import { Recorder } from '../../core/recorder.ts'
import type { Ask, FromServer, GivenRole, RoomState } from '../../core/roles.ts'
import { PresenceClient } from '../../web/presence.ts'
import { SyncClient, type SyncStatus } from '../../web/sync.ts'
import { Checks, LocalServer, until } from './local.ts'

const server = new LocalServer(8815)
const checks = new Checks()
const check = checks.check.bind(checks)
const key = await createOwnerKey()
const { docId } = key
const pause = (ms = 300) => new Promise((r) => setTimeout(r, ms))

async function guest(name: string): Promise<string> {
  const answer = await fetch(`${server.site}api/guest`, { method: 'POST', body: JSON.stringify({ name }), headers: { origin: server.site.slice(0, -1) } })
  return answer.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ')
}
/** A person with one branch open, without any of the page's own rules. */
function join(cookie: string, name: string, branch: BranchId = MAIN) {
  const doc = createDoc()
  const recorder = new Recorder(doc, { author: name, docId, branch })
  const presence = new PresenceClient(doc, name)
  const got = { state: null as RoomState | null, answers: [] as FromServer[], proposal: null as Uint8Array | null, source: null as Uint8Array | null, status: 'offline' as SyncStatus, content: 0 }
  class Socket extends WebSocket {
    constructor(url: string) {
      super(url, { headers: { cookie } } as never)
      this.addEventListener('message', ({ data }) => void (new Uint8Array(data as ArrayBuffer)[0] !== MessageType.control && got.content++))
    }
  }
  const sync: SyncClient = new SyncClient(doc, recorder, `${server.socketUrl(docId)}${branch && `?branch=${branch}`}`, {
    Socket: Socket as unknown as new (url: string) => WebSocket,
    presence,
    pause: 50,
    onStatus: (now) => (got.status = now),
    onProposal: (change) => (got.proposal = change),
    onBranch: (source) => (got.source = source),
    onServer: (message) => {
      if (!('state' in message)) return void got.answers.push(message)
      got.state = message.state
      sync.setHeld(!['owner', 'coowner', 'editor', 'viewer'].includes(message.state.you.role) || message.state.noBranch)
    },
  })
  sync.connect()
  return {
    name, doc, sync, got, recorder, presence, text: textOf(doc),
    has: (text: string) => until(`${name} to have "${text}", not "${textOf(doc)}"`, () => textOf(doc).toString() === text),
    ready: () => until(`${name} to be ready`, () => got.status === 'saved' || got.status === 'held'),
    /** Asks, and waits for the answer. */
    ask: async (ask: Ask) => {
      got.answers = []
      sync.flush()
      sync.ask(ask)
      await until(`an answer to ${ask.ask}`, () => got.answers.length > 0, 5).catch(() => {})
      return JSON.stringify(got.answers[0] ?? null)
    },
  }
}
type Joined = ReturnType<typeof join>
const idOf = (owner: Joined, name: string) => owner.got.state!.people.find((person) => person.name === name)!.id
const give = async (owner: Joined, name: string, role: GivenRole | null) => {
  owner.sync.ask({ ask: 'role', id: idOf(owner, name), role })
  await pause(150)
}
const branchId = (answer: string) => (JSON.parse(answer) as { branched: string }).branched
const review = (person: Joined, wanted: string | null) => until(`${person.name}'s review to be ${wanted}`, () => person.got.state?.you.review === wanted)

try {
  await server.start()
  const cookies = { owner: await guest('Owner'), asha: await guest('Asha'), ravi: await guest('Ravi'), meera: await guest('Meera') }
  const owner = join(cookies.owner, 'Owner')
  await owner.ready()
  const { you, roomKey } = owner.got.state!
  owner.sync.ask({ ask: 'claim', pub: key.pub, ...(await signClaim(key, you.id!, roomKey)) })
  await until('the owner', () => owner.got.state!.you.role === 'owner')
  owner.text.insert(0, 'five red boats')
  const asha = join(cookies.asha, 'Asha')
  const meera = join(cookies.meera, 'Meera')
  await Promise.all([asha.has('five red boats'), meera.has('five red boats')])

  // Starting one.
  const id = branchId(await asha.ask({ ask: 'branch', name: '  Plan \n B ' }))
  const listed = owner.got.state!.branches[0]
  check('an editor can start a branch, and everyone sees it', `${listed?.name} ${listed?.by} ${listed?.closed}`, 'Plan B Asha false')
  check('a name is used once', await owner.ask({ ask: 'branch', name: 'plan b' }), '{"refused":"name"}')
  check('and "main" is taken', await owner.ask({ ask: 'branch', name: 'Main' }), '{"refused":"name"}')
  const ashaThere = join(cookies.asha, 'Asha', id)
  const raviThere = join(cookies.ravi, 'Ravi', id)
  await Promise.all([ashaThere.has('five red boats'), raviThere.has('five red boats')])
  check('it starts with the text and its notes', notesOf(ashaThere.doc).size, 1)

  // Apart from main.
  await Promise.all([ashaThere.ready(), raviThere.ready()])
  await pause()
  const before = [meera.got.content, raviThere.got.content]
  ashaThere.text.delete(0, 4)
  ashaThere.text.insert(0, 'six')
  ashaThere.presence.select({ anchor: 1, head: 1 })
  await raviThere.has('six red boats')
  await pause()
  check('people on main hear nothing of it', `${meera.got.content - before[0]!} ${owner.text}`, '0 five red boats')
  check('people on the branch do', raviThere.got.content > before[1]!, true)
  check('"here" lists only the same branch', [ashaThere, meera].map(({ got }) => got.state!.here.map(({ name }) => name).sort().join()).join(' / '), 'Asha,Ravi / Asha,Meera,Owner')
  check('nor do cursors cross', `${[...raviThere.presence.others.values()].map(({ name }) => name)} / ${[...meera.presence.others.values()].map(({ name }) => name).includes('Ravi')}`, 'Asha / false')

  // Updating from main: different words merge, the same word clashes on the branch only.
  check('nothing new to bring in', await raviThere.ask({ ask: 'update' }), '{"updated":false}')
  owner.text.insert(14, ' today')
  await pause()
  check('an update brings in what is new', await raviThere.ask({ ask: 'update' }), '{"updated":true}')
  await Promise.all([ashaThere, raviThere].map((person) => person.has('six red boats today')))
  check('and main cannot be updated', await owner.ask({ ask: 'update' }).then(() => owner.text.toString()), 'five red boats today')
  owner.doc.transact(() => {
    owner.text.delete(0, 4)
    owner.text.insert(0, 'seven')
  })
  await pause()
  await ashaThere.ask({ ask: 'update' })
  await pause()
  ashaThere.recorder.closeNote()
  const clashes = async (person: Joined) => (await new OwnerPolicy(person.doc, docId).clashes()).map(({ versions }) => versions.map((v) => `${v.author}: ${v.text}`).join(' | ')).join()
  check('the same word is marked on the branch', await clashes(ashaThere), 'Asha: six | Owner: seven')
  check('and not on main', await clashes(owner), '')

  // Someone may be an editor on the page only because the page was changed: the server decides.
  await give(owner, 'Meera', 'viewer')
  check('a viewer cannot start one', await meera.ask({ ask: 'branch', name: 'Mine' }), 'null')
  const meeraThere = join(cookies.meera, 'Meera', id)
  await meeraThere.ready()
  const length = meeraThere.text.length
  meeraThere.text.insert(0, 'HACK ')
  check('or update one', await meeraThere.ask({ ask: 'update' }), 'null')
  check('or write on one', ashaThere.text.length, length)
  await meera.ask({ ask: 'close', id, closed: true }).catch(() => {})
  await raviThere.ask({ ask: 'close', id, closed: true }).catch(() => {})
  check('only its maker, the owner and co-owners can close it', owner.got.state!.branches[0]!.closed, false)
  meera.sync.ask({ ask: 'fetch', id })
  await until('the text of the branch', () => !!meera.got.source)
  check('someone who may read can fetch a branch', Y.decodeUpdate(meera.got.source!).structs.length > 0, true)
  await give(owner, 'Meera', 'blocked')
  await pause()
  meera.got.source = null
  for (const asked of [id, MAIN, 'abcdefabcdef']) meera.sync.ask({ ask: 'fetch', id: asked })
  await pause()
  check('someone blocked cannot', meera.got.source, null)
  const heard = meeraThere.got.content
  ashaThere.text.insert(0, 'My ')
  await pause()
  check('a blocked person hears nothing and sees no branches', `${meeraThere.got.content - heard} ${meeraThere.got.state!.branches.length} ${meeraThere.got.state!.here.length}`, '0 0 0')

  // Changes made offline on the branch after losing access wait there, and never reach main.
  const [mainText, branchText] = [owner.text.toString(), ashaThere.text.toString()]
  await until('Ravi to catch up', () => raviThere.text.toString() === branchText)
  raviThere.sync.disconnect()
  await give(owner, 'Ravi', 'viewer')
  raviThere.text.insert(raviThere.text.length, ' and oars')
  raviThere.sync.connect()
  await review(raviThere, 'pending')
  // Meera could edit before, so what she tried to type is offered to the owner too.
  const waiting = () => owner.got.state!.proposals
  await until('the owner to hear of both', () => waiting().length === 2)
  const from = (name: string, person = owner) => person.got.state!.proposals.find((proposal) => proposal.name === name)!
  check('refused changes say which branch they are for', `${waiting().map(({ name }) => name).sort()} ${waiting().every(({ branch }) => branch === id)}`, 'Meera,Ravi true')
  await owner.ask({ ask: 'accept', id: from('Ravi').id, size: from('Ravi').size })
  check('they cannot be accepted into main', `${owner.text.toString() === mainText} ${waiting().length}`, 'true 2')
  const raviOnMain = join(cookies.ravi, 'Ravi')
  await raviOnMain.ready()
  check('and stop them only on that branch', raviOnMain.got.state!.you.review, null)
  const ownerThere = join(cookies.owner, 'Owner', id)
  await ownerThere.ready()

  // All of it survives a restart.
  const everyone = [owner, asha, ashaThere, raviThere, raviOnMain, ownerThere]
  for (const person of [...everyone, meera, meeraThere]) person.sync.disconnect()
  server.stop()
  await server.start()
  for (const person of everyone) person.sync.connect()
  await Promise.all(everyone.map((person) => person.ready()))
  await until('the proposal after the restart', () => ownerThere.got.state!.proposals.length === 2)
  const late = join(cookies.owner, 'Owner', id)
  await late.has(branchText)
  check('a branch survives a restart', late.text.toString(), branchText)
  const proposal = from('Ravi', ownerThere)
  ownerThere.sync.ask({ ask: 'accept', id: proposal.id, size: proposal.size })
  await ashaThere.has(`${branchText} and oars`)
  check('accepted there, they arrive there only', owner.text.toString(), mainText)
  await review(raviThere, 'accepted')
  check('and the other person still waits', ownerThere.got.state!.proposals.map(({ name }) => name).join(), 'Meera')

  // Closing keeps everything, including what somebody typed on it offline.
  ashaThere.sync.disconnect()
  ashaThere.text.insert(0, 'Late ')
  asha.sync.ask({ ask: 'close', id, closed: true })
  await until('it to be closed', () => owner.got.state!.branches[0]!.closed)
  check('a closed name is free again', branchId(await owner.ask({ ask: 'branch', name: 'Plan B' })).length, 12)
  ashaThere.sync.connect()
  await ownerThere.has(`Late ${branchText} and oars`)
  check('late text on a closed branch is kept', ownerThere.text.toString().startsWith('Late '), true)
  check('it cannot be opened again while its name is in use', await asha.ask({ ask: 'close', id, closed: false }), '{"refused":"name"}')
  const nested = branchId(await ownerThere.ask({ ask: 'branch', name: 'From B' }))
  const there = join(cookies.owner, 'Owner', nested)
  await there.has(ownerThere.text.toString())
  check('a branch can start from a branch', owner.got.state!.branches.find((branch) => branch.id === nested)?.parent === id, true)

  // Limits and made-up addresses.
  for (let i = owner.got.state!.branches.filter(({ closed }) => !closed).length; i < 20; i++) await owner.ask({ ask: 'branch', name: `extra ${i}` })
  check('there is a limit', await owner.ask({ ask: 'branch', name: 'one more' }), '{"refused":"many"}')
  const lost = join(cookies.owner, 'Owner', 'abcdefabcdef')
  await until('an answer', () => !!lost.got.state)
  lost.text.insert(0, 'nowhere')
  await pause()
  check('a branch that does not exist gives and takes nothing', `${lost.got.state!.noBranch} ${lost.got.content}`, 'true 0')
  const bad = await fetch(`${server.site}ws/${docId}?branch=../x`)
  check('a damaged address is refused', bad.status, 404)
  for (const person of [...everyone, late, there, lost]) person.sync.disconnect()
} catch (error) {
  check('no errors', error instanceof Error ? error.stack : error, 'none')
  console.log(server.output.slice(-1500))
}
checks.finish()
