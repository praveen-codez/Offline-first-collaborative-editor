// The sync client against an in-memory room, with fake timers and dropped connections.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import * as Y from 'yjs'
import { createDoc, notesOf, textOf } from '../core/doc.ts'
import { MessageType, pack, unpack } from '../core/protocol.ts'
import { Recorder } from '../core/recorder.ts'
import { SyncClient, type SyncStatus } from '../web/sync.ts'

/** Same behaviour as the server: store, confirm, forward. Checks every update as it arrives. */
class FakeRoom {
  doc = createDoc()
  sockets = new Set<FakeSocket>()
  updates = 0
  loseReplies = false

  receive(from: FakeSocket, raw: ArrayBuffer): void {
    const { type, id, data } = unpack(raw)
    if (type === MessageType.hello) {
      from.deliver(pack(MessageType.missing, 0, Y.encodeStateAsUpdate(this.doc, data)))
      from.deliver(pack(MessageType.hello, 0, Y.encodeStateVector(this.doc)))
      return
    }
    Y.applyUpdate(this.doc, data)
    this.updates++
    expect(unexplained(this.doc)).toEqual([])
    if (!this.loseReplies) from.deliver(pack(MessageType.saved, id))
    for (const other of this.sockets) if (other !== from) other.deliver(pack(MessageType.change, 0, data))
  }
}

/** Characters whose typing or deleting is not covered by any note. */
function unexplained(doc: Y.Doc): string[] {
  const notes = [...notesOf(doc).values()]
  const found: string[] = []
  for (let item = textOf(doc)._start; item; item = item.right) {
    for (let clock = item.id.clock; clock < item.id.clock + item.length; clock++) {
      const { client } = item.id
      if (!notes.some((n) => n.client === client && n.from <= clock && clock < n.to)) found.push(`typed ${client}:${clock}`)
      const deletedByNote = notes.some((n) => n.dels.some(([c, k, l]) => c === client && k <= clock && clock < k + l))
      if (item.deleted && !deletedByNote) found.push(`deleted ${client}:${clock}`)
    }
  }
  return found
}

class FakeSocket {
  onopen: (() => void) | null = null
  onmessage: ((event: { data: ArrayBuffer }) => void) | null = null
  onclose: (() => void) | null = null
  binaryType = ''
  closed = false
  private readonly room: FakeRoom
  constructor(room: FakeRoom) {
    this.room = room
    setTimeout(() => {
      if (this.closed) return
      room.sockets.add(this)
      this.onopen?.()
    }, 5)
  }
  send(frame: Uint8Array<ArrayBuffer>): void {
    const copy = frame.slice().buffer
    setTimeout(() => this.closed || this.room.receive(this, copy), 5)
  }
  deliver(frame: Uint8Array<ArrayBuffer>): void {
    setTimeout(() => this.closed || this.onmessage?.({ data: frame.buffer }), 5)
  }
  close(): void {
    if (this.closed) return
    this.closed = true
    this.room.sockets.delete(this)
    this.onclose?.()
  }
}

function device(room: FakeRoom, author: string) {
  const doc = createDoc()
  const recorder = new Recorder(doc, { author, docId: 'd' })
  const statuses: SyncStatus[] = []
  let socket: FakeSocket | undefined
  class Socket extends FakeSocket {
    constructor() {
      super(room)
      socket = this
    }
  }
  const sync = new SyncClient(doc, recorder, 'ws://test', {
    onStatus: (s) => statuses.push(s),
    Socket: Socket as unknown as new (url: string) => WebSocket,
  })
  return { doc, sync, text: textOf(doc), status: () => statuses.at(-1), drop: () => socket?.close() }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

test('typing reaches another device, and the status follows it', () => {
  const room = new FakeRoom()
  const [asha, ravi] = [device(room, 'Asha'), device(room, 'Ravi')]
  asha.sync.connect()
  ravi.sync.connect()
  vi.advanceTimersByTime(100)
  expect(asha.status()).toBe('saved')
  asha.text.insert(0, 'hello')
  expect(asha.status()).toBe('saving')
  vi.advanceTimersByTime(390)
  expect(ravi.text.toString()).toBe('')
  vi.advanceTimersByTime(100)
  expect(ravi.text.toString()).toBe('hello')
  expect(asha.status()).toBe('saved')
})
test('constant typing is still sent every 2 seconds', () => {
  const room = new FakeRoom()
  const asha = device(room, 'Asha')
  asha.sync.connect()
  vi.advanceTimersByTime(100)
  const before = room.updates
  for (let i = 0; i < 60; i++) {
    asha.text.insert(i, 'x')
    vi.advanceTimersByTime(100)
  }
  expect(room.updates - before).toBeGreaterThanOrEqual(2)
  expect(room.updates - before).toBeLessThanOrEqual(3)
})
test('offline work and unconfirmed work arrive after reconnecting', () => {
  const room = new FakeRoom()
  const asha = device(room, 'Asha')
  asha.sync.connect()
  vi.advanceTimersByTime(100)
  room.loseReplies = true
  asha.text.insert(0, 'one ')
  vi.advanceTimersByTime(500)
  expect(asha.status()).toBe('saving')
  asha.drop()
  expect(asha.status()).toBe('offline')
  asha.text.insert(4, 'two')
  room.loseReplies = false
  vi.advanceTimersByTime(1000)
  expect(room.doc.getText('text').toString()).toBe('one two')
  expect(asha.status()).toBe('saved')
})
test('edits made after the connection drops are not marked as online', () => {
  const room = new FakeRoom()
  const asha = device(room, 'Asha')
  asha.sync.connect()
  vi.advanceTimersByTime(100)
  asha.text.insert(0, 'on')
  asha.drop()
  asha.text.insert(2, 'off')
  vi.advanceTimersByTime(5000)
  const notes = [...notesOf(room.doc).values()].sort((a, b) => a.n - b.n)
  expect(notes.map((n) => [n.from, n.to, n.online])).toEqual([[0, 2, true], [3, 6, false]])
})
test('disconnect stops retrying', () => {
  const room = new FakeRoom()
  const asha = device(room, 'Asha')
  asha.sync.connect()
  vi.advanceTimersByTime(100)
  asha.sync.disconnect()
  vi.advanceTimersByTime(60_000)
  expect(room.sockets.size).toBe(0)
})
test('every update sent includes the note for its text, through random edits and drops', () => {
  let seed = 1
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  let updates = 0
  for (let run = 0; run < 15; run++) {
    const room = new FakeRoom()
    const people = ['Asha', 'Ravi', 'Meera'].map((name) => device(room, name))
    for (const p of people) p.sync.connect()
    for (let step = 0; step < 150; step++) {
      const p = people[random(3)]!
      const at = random(p.text.length + 1)
      const action = random(10)
      if (action < 6) p.text.insert(at, 'abc'.slice(random(3)))
      else if (action < 9) p.text.delete(at, Math.min(random(4), p.text.length - at))
      else p.drop()
      vi.advanceTimersByTime(random(300))
    }
    vi.advanceTimersByTime(30_000)
    for (const p of people) {
      expect(p.text.toString()).toBe(textOf(room.doc).toString())
      expect(p.status()).toBe('saved')
    }
    updates += room.updates
  }
  expect(updates).toBeGreaterThan(300)
})
