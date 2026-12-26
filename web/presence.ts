// Tells others where this person is and what they are typing, and keeps track of everyone else.
import * as Y from 'yjs'
import { describePresence, packPresence, readPresence, type Presence, type Selection, type Unsent } from '../core/presence.ts'

const EVERY = 80 // ms between messages while something changes

/** Someone else who is here. `change` goes up with each message from them. */
export interface Person extends Presence {
  id: number // the server's number for their connection
  change: number
}

export class PresenceClient {
  readonly others = new Map<number, Person>()
  /** Names the server knows people by. They win over what someone's page calls itself. */
  names = new Map<number, string>()
  private readonly doc: Y.Doc
  private readonly name: string
  private readonly watchers: (() => void)[] = []
  private transmit: ((data: Uint8Array) => void) | null = null
  private unsent: Unsent = { from: 0, removed: [] }
  private selection: Selection | null = null
  private lastSent = ''
  private timer: ReturnType<typeof setTimeout> | undefined
  private changes = 0

  constructor(doc: Y.Doc, name: string) {
    this.doc = doc
    this.name = name
    doc.on('afterTransaction', (tr: Y.Transaction) => {
      if (!tr.local || !this.transmit) return
      for (const [client, runs] of tr.deleteSet.clients) for (const { clock, len } of runs) this.unsent.removed.push([client, clock, len])
      this.soon()
    })
  }

  /** Calls `watcher` whenever someone else arrives, leaves, moves or types. */
  watch(watcher: () => void): void {
    this.watchers.push(watcher)
  }

  select(selection: Selection): void {
    this.selection = selection
    this.soon()
  }

  /** The connection is ready, and everything typed so far has been sent. */
  connected(transmit: (data: Uint8Array) => void): void {
    this.transmit = transmit
    this.lastSent = ''
    this.sent()
    this.tell() // so that people who are here already learn about us
  }

  disconnected(): void {
    this.transmit = null
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.others.size) return
    this.others.clear()
    this.changed()
  }

  /** Everything typed so far has been sent, so nothing is left to preview. */
  sent(): void {
    this.unsent = { from: Y.getState(this.doc.store, this.doc.clientID), removed: [] }
    this.soon()
  }

  /** A message about the person on connection `id`. An empty one means that they have gone. */
  receive(id: number, data: Uint8Array): void {
    const isNew = !this.others.has(id)
    if (data.length) {
      const presence = readPresence(data)
      if (!presence) return
      // Someone who reconnected can be here twice until the server notices that the old connection died.
      for (const [old, { client }] of this.others) if (client === presence.client && old !== id) this.others.delete(old)
      this.others.set(id, { ...presence, name: this.names.get(id) || presence.name, id, change: ++this.changes })
      if (isNew) {
        this.lastSent = '' // they do not know us yet
        this.soon()
      }
    } else if (!this.others.delete(id)) return
    this.changed()
  }

  private soon(): void {
    // While alone, there is nobody to tell, so no messages are used up.
    if (!this.transmit || !this.others.size) return
    this.timer ??= setTimeout(() => {
      this.timer = undefined
      this.tell()
    }, EVERY)
  }

  private tell(): void {
    const data = packPresence(describePresence(this.doc, this.name, this.unsent, this.selection))
    const text = new TextDecoder().decode(data)
    if (!this.transmit || text === this.lastSent) return
    this.lastSent = text
    this.transmit(data)
  }

  private changed(): void {
    for (const watcher of this.watchers) watcher()
  }
}
