// Sync client. Text never leaves without its note: every send path calls closeNote() first.
import * as Y from 'yjs'
import { MessageType, pack, unpack, type Message } from '../core/protocol.ts'
import { isTidying, type Recorder } from '../core/recorder.ts'
import { packJson, type Ask, type FromServer } from '../core/room-messages.ts'
import type { PresenceClient } from './presence.ts'

/** `held`: connected, but this person may not read the document. */
export type SyncStatus = 'offline' | 'saving' | 'saved' | 'held'

/** Origin of changes that came from the server. */
export const REMOTE = 'remote'

const FIRST_RETRY = 500
const LONGEST_RETRY = 10_000
/** A dead connection can stay "open" for minutes. After this long with no answer, treat it as lost. */
const REPLY_LIMIT = 20_000

export interface SyncOptions {
  pause?: number // send this long after typing stops
  maxWait?: number // or this often while typing continues
  onStatus?: (status: SyncStatus) => void
  presence?: PresenceClient // cursors and unsent letters
  prepare?: () => Promise<unknown> // runs before each connection; if it fails, that counts as offline
  onServer?: (message: FromServer) => void // roles, people and grants
  onProposal?: (change: Uint8Array) => void // the answer to asking to look at someone's changes
  onBranch?: (source: Uint8Array) => void // the answer to asking for a branch's text
  Socket?: new (url: string) => WebSocket
}

type Timer = ReturnType<typeof setTimeout> | undefined

export class SyncClient {
  private readonly doc: Y.Doc
  private readonly recorder: Recorder
  private url: string
  private readonly pause: number
  private readonly maxWait: number
  private readonly onStatus: (status: SyncStatus) => void
  private readonly presence: PresenceClient | undefined
  private readonly Socket: new (url: string) => WebSocket
  private readonly prepare: SyncOptions['prepare']
  private readonly onServer: (message: FromServer) => void
  private readonly onProposal: (change: Uint8Array) => void
  private readonly onBranch: (source: Uint8Array) => void

  private socket: WebSocket | null = null
  private ready = false // the handshake is finished
  private caughtUp = false // this connection has delivered what this device lacked
  private stopped = true
  private held = false
  private attempt = 0 // goes up with each connection, so that an earlier one cannot carry on
  private queue: Uint8Array[] = []
  private readonly unconfirmed = new Set<number>()
  private lastId = 0
  private tries = 0
  private pauseTimer: Timer
  private maxWaitTimer: Timer
  private retryTimer: Timer
  private replyTimer: Timer

  constructor(
    doc: Y.Doc,
    recorder: Recorder,
    url: string,
    { pause = 400, maxWait = 2000, onStatus = () => {}, presence, prepare, onServer = () => {}, onProposal = () => {}, onBranch = () => {}, Socket = WebSocket }: SyncOptions = {},
  ) {
    this.doc = doc
    this.recorder = recorder
    this.url = url
    this.pause = pause
    this.maxWait = maxWait
    this.onStatus = onStatus
    this.presence = presence
    this.Socket = Socket
    this.prepare = prepare
    this.onServer = onServer
    this.onProposal = onProposal
    this.onBranch = onBranch
    recorder.isOnline = () => this.ready
    doc.on('update', (update: Uint8Array, origin: unknown, _doc: Y.Doc, tr: Y.Transaction) => {
      if (origin === REMOTE || isTidying(tr)) return
      if (this.ready) {
        this.queue.push(update)
        this.schedule()
      }
      this.report()
    })
  }

  connect(): void {
    this.stopped = false
    const attempt = ++this.attempt
    if (!this.prepare) return this.open()
    this.prepare().then(
      () => attempt === this.attempt && this.open(),
      () => attempt === this.attempt && this.lose(),
    )
  }

  private open(): void {
    this.held = false // until the server says otherwise
    const socket = new this.Socket(this.url)
    this.socket = socket
    this.caughtUp = false
    socket.binaryType = 'arraybuffer'
    socket.onopen = () => {
      if (socket === this.socket) this.sayHello()
    }
    socket.onmessage = (event: MessageEvent<ArrayBuffer>) => {
      if (socket !== this.socket) return
      this.receive(unpack(event.data))
      this.expectReply()
    }
    socket.onclose = () => {
      if (socket === this.socket) this.lose()
    }
    this.expectReply()
  }

  private sayHello(): void {
    this.socket?.send(pack(MessageType.hello, 0, Y.encodeStateVector(this.doc)))
  }

  /** From the next connection on, the share link is not sent: it has done its work, and must not work twice. */
  dropLink(): void {
    const url = new URL(this.url)
    url.searchParams.delete('link')
    this.url = url.href
  }

  /** Asks the server for something about people or rules. Lost if offline, as rules are only changed online. */
  ask(ask: Ask): void {
    if (this.socket?.readyState === 1) this.socket.send(pack(MessageType.control, 0, packJson(ask)))
  }

  /** Whether the server lets this person read. When it starts to, this fetches the document. */
  setHeld(held: boolean): void {
    if (held === this.held) return
    this.held = held
    if (held) this.goOffline()
    this.caughtUp = false
    if (!held) this.sayHello()
    this.expectReply()
    this.report()
  }

  /** The browser says the network has gone. Its connections may not notice for a while. */
  networkLost(): void {
    if (!this.stopped) this.lose()
  }

  /** The network is back, so do not wait for the next retry. */
  networkBack(): void {
    if (this.stopped || this.ready) return
    clearTimeout(this.retryTimer)
    this.tries = 0
    this.dropSocket()
    this.connect()
  }

  disconnect(): void {
    this.stopped = true
    this.held = false
    clearTimeout(this.retryTimer)
    this.goOffline()
    this.dropSocket()
  }

  private lose(): void {
    this.held = false
    this.goOffline()
    this.dropSocket()
    clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => this.connect(), this.retryDelay())
  }

  /** Forgets the socket before closing it, so that its close event is ignored. */
  private dropSocket(): void {
    this.attempt++
    clearTimeout(this.replyTimer)
    const socket = this.socket
    this.socket = null
    socket?.close()
  }

  /** Starts the wait again while an answer is due, and stops it when none is. */
  private expectReply(): void {
    clearTimeout(this.replyTimer)
    if (this.socket && ((!this.ready && !this.held) || this.unconfirmed.size)) {
      this.replyTimer = setTimeout(() => this.lose(), REPLY_LIMIT)
    }
  }

  private receive({ type, id, data }: Message): void {
    if (type === MessageType.presence) {
      this.presence?.receive(id, data)
      return // it changes nothing in the document, so the open note can stay open
    }
    if (type === MessageType.control) return this.onServer(JSON.parse(new TextDecoder().decode(data)) as FromServer)
    if (type === MessageType.proposal) return this.onProposal(data)
    if (type === MessageType.branch) return this.onBranch(data)
    if (type === MessageType.saved || type === MessageType.refused) {
      this.unconfirmed.delete(id) // refused: the server says separately what becomes of the change
      this.tries = 0 // only now: a server that answers but cannot save should be retried less and less often
      this.report()
      return
    }
    // The server can forward a change before it answers our hello. Its answer will include that change. Applied
    // now, it could delete text while its note still waits for something we lack.
    if (type === MessageType.change && !this.caughtUp) return
    if (type === MessageType.missing) this.caughtUp = true
    this.recorder.closeNote() // before applying anything
    if (type === MessageType.missing || type === MessageType.change) Y.applyUpdate(this.doc, data, REMOTE)
    if (type === MessageType.hello) {
      this.send(MessageType.missing, Y.encodeStateAsUpdate(this.doc, data))
      if (this.held) return // it only asked for what this person typed before they lost access
      this.ready = true
      this.report()
      this.presence?.connected((presence) => this.socket?.send(pack(MessageType.presence, 0, presence)))
    }
  }

  private goOffline(): void {
    this.recorder.closeNote() // while isOnline() still gives the old answer
    this.ready = false
    this.presence?.disconnected()
    // The next handshake resends anything the server did not store.
    this.queue = []
    this.unconfirmed.clear()
    this.clearSendTimers()
    this.report()
  }

  private schedule(): void {
    clearTimeout(this.pauseTimer)
    this.pauseTimer = setTimeout(() => this.flush(), this.pause)
    this.maxWaitTimer ??= setTimeout(() => this.flush(), this.maxWait)
  }

  /** Sends everything now, without waiting for a pause in typing. */
  flush(): void {
    if (this.ready) {
      this.recorder.closeNote() // adds the note to the queue, and starts the timers again
      if (this.queue.length) {
        const update = Y.mergeUpdates(this.queue)
        this.queue = []
        this.send(MessageType.change, update)
        this.presence?.sent()
      }
    }
    this.clearSendTimers()
    this.report()
  }

  private send(type: number, data: Uint8Array): void {
    const id = ++this.lastId
    this.unconfirmed.add(id)
    this.socket?.send(pack(type, id, data))
    if (this.unconfirmed.size === 1) this.expectReply() // later sends must not extend the wait
  }

  private clearSendTimers(): void {
    clearTimeout(this.pauseTimer)
    clearTimeout(this.maxWaitTimer)
    this.maxWaitTimer = undefined
  }

  /** Doubles each time up to the limit, with a random part so that everyone does not reconnect at once. */
  private retryDelay(): number {
    return Math.min(LONGEST_RETRY, FIRST_RETRY * 2 ** this.tries++) * (0.5 + Math.random() / 2)
  }

  private report(): void {
    if (this.held) this.onStatus('held')
    else if (!this.ready) this.onStatus('offline')
    else this.onStatus(this.unconfirmed.size || this.queue.length ? 'saving' : 'saved')
  }
}
