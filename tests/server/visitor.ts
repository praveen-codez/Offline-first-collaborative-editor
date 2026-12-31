// People without a page: they have a cookie, open a branch and do whatever they like. Used to test what the
// server allows, so none of the page's own rules are here.
import type * as Y from 'yjs'
import { MAIN, type BranchId } from '../../core/branches.ts'
import { createDoc, textOf } from '../../core/doc.ts'
import { signClaim, type Owner } from '../../core/owner.ts'
import { MessageType } from '../../core/protocol.ts'
import { Recorder } from '../../core/recorder.ts'
import type { Ask, FromServer, RoomState } from '../../core/room-messages.ts'
import type { GivenRole } from '../../core/roles.ts'
import { PresenceClient } from '../../web/presence.ts'
import { SyncClient, type SyncStatus } from '../../web/sync.ts'
import { Browser, PASSWORD } from './browser.ts'
import { type LocalServer, until } from './local.ts'

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** A person with one branch open, without any of the page's own rules. */
function openBranch(server: LocalServer, docId: string, cookie: string, name: string, branch: BranchId = MAIN, doc = createDoc()) {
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
  /** The room answers in order. So once it has answered something sent later, it will not answer what came before. */
  async function fence(): Promise<void> {
    const { source } = got
    got.source = null
    sync.ask({ ask: 'fetch', id: MAIN })
    const answered = () => got.answers.findIndex((answer) => 'text' in answer && answer.text === MAIN)
    // Whoever may not read gets no answer to that either.
    await until('the fence', () => answered() >= 0 && !!got.source, 3).catch(() => {})
    if (answered() >= 0) got.answers.splice(answered(), 1)
    got.source = source
  }
  return {
    name, doc, sync, got, recorder, presence, text: textOf(doc),
    has: (text: string) => until(`${name} to have "${text}", not "${textOf(doc)}"`, () => textOf(doc).toString() === text),
    ready: () => until(`${name} to be ready`, () => got.status === 'saved' || got.status === 'held'),
    /** Asks, and waits for the answer. */
    ask: async (ask: Ask) => {
      got.answers = []
      sync.flush()
      sync.ask(ask)
      await pause(20)
      if (!got.answers.length) await fence()
      return JSON.stringify(got.answers[0] ?? null)
    },
  }
}
export type Joined = ReturnType<typeof openBranch>

export function visitors(server: LocalServer, key: Owner) {
  const { docId } = key
  async function enter(name: string, action: string, body: object): Promise<string> {
    const browser = new Browser(server.site)
    const answer = await browser.ask(action, body)
    if (answer !== 'ok') throw new Error(`${action}: ${answer}`)
    await browser.ask('name', { name })
    return browser.header
  }
  const guest = (name: string) => enter(name, 'guest', { name })
  const member = (name: string, username = `${name.toLowerCase()}-${Math.random().toString(36).slice(2, 8)}`) => enter(name, 'sign-up', { username, password: PASSWORD })
  /** With `doc`, they bring a copy they had before. */
  const join = (cookie: string, name: string, branch: BranchId = MAIN, doc?: Y.Doc) => openBranch(server, docId, cookie, name, branch, doc)
  const idOf = (owner: Joined, name: string) => owner.got.state!.people.find((person) => person.name === name)!.id
  const give = async (owner: Joined, name: string, role: GivenRole | null) => {
    owner.sync.ask({ ask: 'role', id: idOf(owner, name), role })
    await pause(150)
  }
  /** Proves that this person holds the owner key. */
  const showKey = async (person: Joined) => {
    await until('the room', () => !!person.got.state)
    const { you, roomKey } = person.got.state!
    person.sync.ask({ ask: 'claim', pub: key.pub, ...(await signClaim(key, you.id!, roomKey)) })
  }
  /** Makes somebody the owner. The document is private from then on. */
  const own = async (person: Joined) => {
    await showKey(person)
    await until('the owner', () => person.got.state!.you.role === 'owner')
  }
  /** The same, and then everybody may edit: most tests are not about who may open it. */
  const claim = async (person: Joined) => {
    await own(person)
    person.sync.ask({ ask: 'access', access: 'edit' })
    person.sync.ask({ ask: 'guests', on: true })
    await until('the rule', () => person.got.state!.access === 'edit' && person.got.state!.guests)
  }
  return { guest, member, join, idOf, give, showKey, own, claim }
}
