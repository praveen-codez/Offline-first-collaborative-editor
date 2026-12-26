// One Durable Object per document. It stores changes, forwards them to those who may read them, and decides who
// may do what. It knows nothing about clashes.
import { DurableObject } from 'cloudflare:workers'
import * as Y from 'yjs'
import { addsAnything, hasGrantedPick } from '../core/changes.ts'
import { createDoc } from '../core/doc.ts'
import { packPresence, readPresence } from '../core/presence.ts'
import { MessageType, pack, unpack } from '../core/protocol.ts'
import { canRead, canSettle, canWrite, packJson, readAsk, type Ask, type FromServer, type RoomState, type User } from '../core/roles.ts'
import { DocumentAccess } from './access.ts'
import type { Env } from './worker.ts'

/** How the Worker tells a room who is connecting. A browser cannot set it: the Worker always replaces it. */
export const VISITOR = 'x-visitor'
export interface Visitor {
  docId: string
  user: User | null // null: a connection that did not say who it is
  google: boolean // people can sign in on this server
}
/** Kept with each connection, as the room's memory is lost whenever it sleeps. */
interface Connection extends Visitor {
  id: number // tells connections apart
}

const COMPACT_AFTER = 500 // changes
const MAX_PRESENCE = 32_000 // bytes
const MAX_FRAME = 16_000_000 // bytes; several pictures added offline arrive as one message
const MAX_ROW = 1_000_000 // bytes; SQLite allows 2 MB
const MAX_PROPOSAL = 1_900_000 // bytes; one row

export class Room extends DurableObject<Env> {
  private readonly sql: SqlStorage
  private readonly doc = createDoc()
  private readonly access: DocumentAccess
  private storedChanges = 0

  // Memory is lost whenever the room sleeps, so the document is rebuilt from SQLite each time it wakes.
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.sql.exec('CREATE TABLE IF NOT EXISTS changes(id INTEGER PRIMARY KEY AUTOINCREMENT, data BLOB NOT NULL)')
    this.sql.exec('CREATE TABLE IF NOT EXISTS snapshot(part INTEGER PRIMARY KEY, data BLOB NOT NULL)')
    // Changes from people who lost the right to edit while offline. The owner accepts or rejects them.
    this.sql.exec('CREATE TABLE IF NOT EXISTS proposals(person TEXT PRIMARY KEY, data BLOB NOT NULL)')
    this.access = new DocumentAccess(this.sql)

    const parts = this.sql.exec<{ data: ArrayBuffer }>('SELECT data FROM snapshot ORDER BY part').toArray()
    if (parts.length) Y.applyUpdate(this.doc, join(parts.map((row) => new Uint8Array(row.data))))
    for (const row of this.sql.exec<{ data: ArrayBuffer }>('SELECT data FROM changes ORDER BY id')) {
      Y.applyUpdate(this.doc, new Uint8Array(row.data))
      this.storedChanges++
    }
  }

  override async fetch(request: Request): Promise<Response> {
    const visitor = JSON.parse(decodeURIComponent(request.headers.get(VISITOR)!)) as Visitor
    await this.access.roomKey() // made once, before anyone needs it
    const { 0: client, 1: server } = new WebSocketPair()
    this.ctx.acceptWebSocket(server) // lets the room sleep while people stay connected
    server.serializeAttachment({ ...visitor, id: crypto.getRandomValues(new Uint32Array(1))[0]! } satisfies Connection)
    if (visitor.user) this.access.arrive(visitor.user)
    this.tellOthers(server)
    return new Response(null, { status: 101, webSocket: client })
  }

  override async webSocketMessage(socket: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw === 'string' || raw.byteLength < 5 || raw.byteLength > MAX_FRAME) {
      socket.close(1009, 'bad message')
      return
    }
    const { type, id, data } = unpack(raw)
    if (type === MessageType.hello) this.greet(socket, data)
    else if (type === MessageType.missing || type === MessageType.change) this.receive(socket, type, id, data)
    else if (type === MessageType.presence && data.length && data.length <= MAX_PRESENCE) this.showPresence(socket, data)
    else if (type === MessageType.control) {
      const ask = readAsk(data)
      if (ask) await this.answer(socket, ask)
    }
  }

  override webSocketClose(socket: WebSocket, code: number): void {
    try {
      socket.close(code === 1005 || code === 1006 ? 1000 : code) // those two codes may not be sent
    } catch {
      // already closed
    }
    this.sendToReaders(socket, pack(MessageType.presence, connectionOf(socket).id)) // no data: they have gone
    this.tellOthers(socket, socket)
  }

  /* People and rules */

  private roleOf(socket: WebSocket) {
    return this.access.roleOf(connectionOf(socket).user)
  }

  /** What one person may know about the document's people and rules. */
  private stateFor(socket: WebSocket, leaving?: WebSocket): RoomState {
    const { user } = connectionOf(socket)
    const role = this.access.roleOf(user)
    const { owners, access, guests, roomSig } = this.access.settings
    const boss = this.access.owner()
    const person = user ? this.access.people.get(user.id) : undefined
    const others = canRead(role) ? this.ctx.getWebSockets().filter((other) => other !== leaving) : []
    return {
      you: { id: user?.id ?? null, role, review: person?.review ?? null },
      // Guests learn the owner's name only.
      owner: boss ? { name: boss.name, email: user && !user.guest ? boss.email : null } : null,
      access,
      guests,
      here: others.map((other) => ({ connection: connectionOf(other).id, name: this.nameOf(other), role: this.roleOf(other) })),
      people: canSettle(role) && owners.length ? this.access.list() : [],
      proposals: canSettle(role) ? this.proposals() : [],
      roomKey: this.access.roomPub,
      signed: !!roomSig,
    }
  }
  private nameOf(socket: WebSocket): string {
    const { user } = connectionOf(socket)
    return (user && this.access.people.get(user.id)?.name) ?? user?.name ?? ''
  }
  private proposals(): RoomState['proposals'] {
    return this.sql.exec<{ person: string; size: number }>('SELECT person, length(data) AS size FROM proposals').toArray().map(({ person, size }) => ({ id: person, name: this.access.people.get(person)?.name ?? 'Someone', size }))
  }

  private tell(socket: WebSocket, leaving?: WebSocket): void {
    send(socket, pack(MessageType.control, 0, packJson({ state: this.stateFor(socket, leaving) })))
  }
  private tellOthers(socket: WebSocket, except?: WebSocket): void {
    for (const other of this.ctx.getWebSockets()) if (other !== socket) this.tell(other, except)
  }
  private tellEveryone(): void {
    const sockets = this.ctx.getWebSockets()
    this.access.trustWriters(sockets.flatMap((socket) => connectionOf(socket).user ?? []))
    for (const socket of sockets) this.tell(socket)
  }

  /** Something a page asks for. Every rule about who may ask for what is here, whatever the page showed. */
  private async answer(socket: WebSocket, ask: Ask): Promise<void> {
    const { user, docId, google } = connectionOf(socket)
    if (!user) return
    const { access } = this
    const role = access.roleOf(user)
    switch (ask.ask) {
      case 'claim':
        // Where people can sign in, a guest's browser is too easily lost to own a document.
        if ((user.guest && google) || !(await access.claim(user, docId, ask))) return
        break
      case 'key': {
        const grant = canSettle(role) ? await access.grant(docId, ask.pub, user.id) : null
        if (grant) send(socket, pack(MessageType.control, 0, packJson({ grant } satisfies FromServer)))
        return
      }
      case 'role':
        if (role !== 'owner') return
        access.give(ask.id, ask.role)
        break
      case 'invite':
        if (role !== 'owner') return
        access.invite(ask.email, ask.role)
        break
      case 'access':
        if (role !== 'owner') return
        access.change({ access: ask.access, guests: ask.guests })
        break
      case 'look': {
        const data = canSettle(role) ? this.proposal(ask.id) : null
        if (data) send(socket, pack(MessageType.proposal, 0, data))
        return
      }
      case 'accept':
      case 'reject': {
        const data = canSettle(role) ? this.proposal(ask.id) : null
        if (!data) return
        if (data.length !== ask.size) break // more has arrived since they looked, so show them that first
        if (ask.ask === 'accept' && !this.keep(socket, data)) return
        this.sql.exec('DELETE FROM proposals WHERE person = ?', ask.id)
        access.setReview(ask.id, ask.ask === 'accept' ? 'accepted' : 'rejected')
        if (ask.ask === 'accept') this.sendToReaders(null, pack(MessageType.change, 0, data))
        break
      }
      case 'seen':
        if (access.people.get(user.id)?.review === 'pending') return // the owner has yet to decide
        access.setReview(user.id, null)
        break
    }
    this.tellEveryone()
  }

  private proposal(person: string): Uint8Array | null {
    const [row] = this.sql.exec<{ data: ArrayBuffer }>('SELECT data FROM proposals WHERE person = ?', person).toArray()
    return row ? new Uint8Array(row.data) : null
  }

  /** Where someone is and what they are typing. Never stored. */
  private showPresence(socket: WebSocket, data: Uint8Array): void {
    const role = this.roleOf(socket)
    if (!canRead(role)) return
    let shown: Uint8Array | null = data
    if (!canWrite(role)) {
      const presence = readPresence(data) // someone who may not edit must not draw letters into others' text either
      shown = presence && packPresence({ ...presence, added: [], removed: [] })
    }
    if (shown) this.sendToReaders(socket, pack(MessageType.presence, connectionOf(socket).id, shown))
  }

  private sendToReaders(except: WebSocket | null, frame: Uint8Array): void {
    for (const other of this.ctx.getWebSockets()) if (other !== except && canRead(this.roleOf(other))) send(other, frame)
  }

  /* The document */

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
    this.tell(socket)
    const { user } = connectionOf(socket)
    const mayRead = canRead(this.access.roleOf(user))
    if (mayRead) socket.send(pack(MessageType.missing, 0, missing))
    // Someone who lost access gets no text, but is still asked for what they typed before they knew.
    if (mayRead || (user && this.access.people.get(user.id)?.trusted)) socket.send(pack(MessageType.hello, 0, Y.encodeStateVector(this.doc)))
  }

  private receive(socket: WebSocket, type: number, id: number, data: Uint8Array): void {
    let change: ReturnType<typeof Y.decodeUpdate>
    try {
      change = Y.decodeUpdate(data) // applying a damaged update could leave half of it in memory
    } catch {
      socket.close(1007, 'bad change')
      return
    }
    const { user } = connectionOf(socket)
    const role = this.access.roleOf(user)
    const review = user && this.access.people.get(user.id)?.review
    // While the owner has yet to decide about someone's changes, or has rejected them, their copy still holds them.
    const allowed = canWrite(role) && (!review || review === 'accepted') && (canSettle(role) || !hasGrantedPick(change))
    if ((type === MessageType.missing || !allowed) && !addsAnything(this.doc, change)) {
      send(socket, pack(MessageType.saved, id)) // most reconnections, so do not use up a row
      return
    }
    if (!allowed) {
      send(socket, pack(MessageType.refused, id))
      if (user) this.propose(user, data)
      return
    }
    if (!this.keep(socket, data)) return
    socket.send(pack(MessageType.saved, id)) // Durable Objects hold this back until the write is on disk
    this.sendToReaders(socket, pack(MessageType.change, 0, data))
  }

  /** Stores a change and adds it to the document. False if it could not be stored. */
  private keep(socket: WebSocket, data: Uint8Array): boolean {
    // Store before applying. Otherwise, after a failed write, the next handshake would claim to have
    // text that is not stored, and the browser would never send it again.
    try {
      this.store(data)
    } catch (error) {
      console.error('Could not store a change', error)
      socket.close(1011, 'not saved')
      return false
    }
    this.storedChanges++
    Y.applyUpdate(this.doc, data)
    if (this.storedChanges >= COMPACT_AFTER) this.compact()
    return true
  }

  /** Keeps changes from someone who could edit before, for the owner to accept or reject. */
  private propose({ id }: User, data: Uint8Array): void {
    const person = this.access.people.get(id)
    if (!person?.trusted || person.review === 'rejected' || person.review === 'too-big') return
    const before = this.proposal(id)
    const all = before ? Y.mergeUpdates([before, data]) : data
    if (before && all.length === before.length) return // sent again after reconnecting
    if (all.length > MAX_PROPOSAL) {
      this.sql.exec('DELETE FROM proposals WHERE person = ?', id)
      this.access.setReview(id, 'too-big')
    } else {
      this.sql.exec('INSERT OR REPLACE INTO proposals(person, data) VALUES(?, ?)', id, all)
      this.access.setReview(id, 'pending')
    }
    this.tellEveryone()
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

const connectionOf = (socket: WebSocket): Connection => socket.deserializeAttachment() as Connection

function send(socket: WebSocket, frame: Uint8Array): void {
  try {
    socket.send(frame)
  } catch {
    // it is closing; it will catch up when it reconnects
  }
}
