// One Durable Object per document. It stores changes and forwards them, and knows nothing about clashes.
import { DurableObject } from 'cloudflare:workers'
import * as Y from 'yjs'
import { createDoc } from '../core/doc.ts'
import { MessageType, pack, unpack } from '../core/protocol.ts'

export interface Env {
  ROOM: DurableObjectNamespace<Room>
}

const COMPACT_AFTER = 500 // changes
const MAX_PRESENCE = 32_000 // bytes
const MAX_FRAME = 16_000_000 // bytes; several pictures added offline arrive as one message
const MAX_ROW = 1_000_000 // bytes; SQLite allows 2 MB

export class Room extends DurableObject<Env> {
  private readonly sql: SqlStorage
  private readonly doc = createDoc()
  private storedChanges = 0

  // Memory is lost whenever the room sleeps, so the document is rebuilt from SQLite each time it wakes.
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.sql.exec('CREATE TABLE IF NOT EXISTS changes(id INTEGER PRIMARY KEY AUTOINCREMENT, data BLOB NOT NULL)')
    this.sql.exec('CREATE TABLE IF NOT EXISTS snapshot(part INTEGER PRIMARY KEY, data BLOB NOT NULL)')

    const parts = this.sql.exec<{ data: ArrayBuffer }>('SELECT data FROM snapshot ORDER BY part').toArray()
    if (parts.length) Y.applyUpdate(this.doc, join(parts.map((row) => new Uint8Array(row.data))))
    for (const row of this.sql.exec<{ data: ArrayBuffer }>('SELECT data FROM changes ORDER BY id')) {
      Y.applyUpdate(this.doc, new Uint8Array(row.data))
      this.storedChanges++
    }
  }

  override async fetch(_request: Request): Promise<Response> {
    const { 0: client, 1: server } = new WebSocketPair()
    this.ctx.acceptWebSocket(server) // lets the room sleep while people stay connected
    server.serializeAttachment(crypto.getRandomValues(new Uint32Array(1))[0]) // tells people apart, even after a sleep
    return new Response(null, { status: 101, webSocket: client })
  }

  override webSocketMessage(socket: WebSocket, raw: string | ArrayBuffer): void {
    if (typeof raw === 'string' || raw.byteLength < 5 || raw.byteLength > MAX_FRAME) {
      socket.close(1009, 'bad message')
      return
    }
    const { type, id, data } = unpack(raw)
    if (type === MessageType.hello) this.greet(socket, data)
    else if (type === MessageType.missing || type === MessageType.change) this.accept(socket, id, data)
    else if (type === MessageType.presence && data.length && data.length <= MAX_PRESENCE) this.passOn(socket, data)
  }

  override webSocketClose(socket: WebSocket, code: number): void {
    try {
      socket.close(code === 1005 || code === 1006 ? 1000 : code) // those two codes may not be sent
    } catch {
      // already closed
    }
    this.passOn(socket)
  }

  /** Tells the others where someone is, or with no data, that they have gone. Never stored. */
  private passOn(socket: WebSocket, data?: Uint8Array): void {
    this.sendToOthers(socket, pack(MessageType.presence, socket.deserializeAttachment() as number, data))
  }

  private sendToOthers(socket: WebSocket, frame: Uint8Array): void {
    for (const other of this.ctx.getWebSockets()) {
      if (other === socket) continue
      try {
        other.send(frame)
      } catch {
        // it is closing; it will catch up when it reconnects
      }
    }
  }

  /** Overridden in tests to imitate a full or failing store. */
  protected store(data: Uint8Array): void {
    if (data.length <= MAX_ROW) this.sql.exec('INSERT INTO changes(data) VALUES(?)', data)
    else this.storeAll(Y.mergeUpdates([Y.encodeStateAsUpdate(this.doc), data])) // too big for one row
  }

  private greet(socket: WebSocket, theirState: Uint8Array): void {
    let missing: Uint8Array
    try {
      missing = Y.encodeStateAsUpdate(this.doc, theirState)
    } catch {
      socket.close(1007, 'bad hello')
      return
    }
    socket.send(pack(MessageType.missing, 0, missing))
    socket.send(pack(MessageType.hello, 0, Y.encodeStateVector(this.doc)))
  }

  private accept(socket: WebSocket, id: number, data: Uint8Array): void {
    try {
      Y.decodeUpdate(data) // applying a damaged update could leave half of it in memory
    } catch {
      socket.close(1007, 'bad change')
      return
    }
    // Store before applying. Otherwise, after a failed write, the next handshake would claim to have
    // text that is not stored, and the browser would never send it again.
    try {
      this.store(data)
    } catch (error) {
      console.error('Could not store a change', error)
      socket.close(1011, 'not saved')
      return
    }
    this.storedChanges++
    Y.applyUpdate(this.doc, data)

    socket.send(pack(MessageType.saved, id)) // Durable Objects hold this back until the write is on disk
    this.sendToOthers(socket, pack(MessageType.change, 0, data))
    if (this.storedChanges >= COMPACT_AFTER) this.compact()
  }

  /** Merges all changes into one snapshot, so that waking up stays fast. */
  private compact(): void {
    this.storeAll(Y.encodeStateAsUpdate(this.doc))
    this.storedChanges = 0
  }

  /** Replaces everything stored with one snapshot, cut into rows. */
  private storeAll(all: Uint8Array): void {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM snapshot')
      for (let start = 0, part = 0; start < all.length; start += MAX_ROW, part++) {
        this.sql.exec('INSERT INTO snapshot(part, data) VALUES(?, ?)', part, all.slice(start, start + MAX_ROW))
      }
      this.sql.exec('DELETE FROM changes')
    })
  }
}

function join(parts: Uint8Array[]): Uint8Array {
  const all = new Uint8Array(parts.reduce((size, part) => size + part.length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}

// The Worker entry. Only /ws/* reaches it; the built site is served before it runs.
export default {
  async fetch(request, env) {
    const docId = new URL(request.url).pathname.match(/^\/ws\/([0-9a-f]{32})$/)?.[1]
    if (!docId) return new Response('Not found', { status: 404 })
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 })
    return env.ROOM.getByName(docId).fetch(request)
  },
} satisfies ExportedHandler<Env>
