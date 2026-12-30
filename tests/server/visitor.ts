// People without a page: guests with a cookie, who open a branch and do whatever they like. Used to test what the
// server allows, so none of the page's own rules are here.
import { MAIN, type BranchId } from '../../core/branches.ts'
import { createDoc, textOf } from '../../core/doc.ts'
import { signClaim, type Owner } from '../../core/owner.ts'
import { MessageType } from '../../core/protocol.ts'
import { Recorder } from '../../core/recorder.ts'
import type { Ask, FromServer, RoomState } from '../../core/room-messages.ts'
import type { GivenRole } from '../../core/roles.ts'
import { PresenceClient } from '../../web/presence.ts'
import { SyncClient, type SyncStatus } from '../../web/sync.ts'
import { type LocalServer, until } from './local.ts'

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** A person with one branch open, without any of the page's own rules. */
function openBranch(server: LocalServer, docId: string, cookie: string, name: string, branch: BranchId = MAIN) {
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
export type Joined = ReturnType<typeof openBranch>

export function visitors(server: LocalServer, key: Owner) {
  const { docId } = key
  async function guest(name: string): Promise<string> {
    const answer = await fetch(`${server.site}api/guest`, { method: 'POST', body: JSON.stringify({ name }), headers: { origin: server.site.slice(0, -1) } })
    return answer.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ')
  }
  const join = (cookie: string, name: string, branch: BranchId = MAIN) => openBranch(server, docId, cookie, name, branch)
  const idOf = (owner: Joined, name: string) => owner.got.state!.people.find((person) => person.name === name)!.id
  const give = async (owner: Joined, name: string, role: GivenRole | null) => {
    owner.sync.ask({ ask: 'role', id: idOf(owner, name), role })
    await pause(150)
  }
  const claim = async (person: Joined) => {
    const { you, roomKey } = person.got.state!
    person.sync.ask({ ask: 'claim', pub: key.pub, ...(await signClaim(key, you.id!, roomKey)) })
    await until('the owner', () => person.got.state!.you.role === 'owner')
  }
  return { guest, join, give, claim }
}
