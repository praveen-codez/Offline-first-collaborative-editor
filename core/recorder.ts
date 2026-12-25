// Edit recorder. One note = one person's edits between two moments of sending or receiving.
import * as Y from 'yjs'
import type { Clash } from './clashes.ts'
import { noteKey, notesOf, textOf, type DeletedRun, type Note } from './doc.ts'
import { signPick, type Owner } from './owner.ts'

/** Transaction origins the recorder writes itself, and so must not record. */
export const NOTE = 'note'
export const PICK = 'pick'

/** Must be synchronous, like localStorage, so a crash cannot lose the unfinished note. */
export type NoteStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

type OpenNote = Omit<Note, 'to'>

/** What survives a crash. Closed notes stay a while, because the document is saved a moment later than this. */
interface Kept {
  closed: Note[]
  open: OpenNote | null
}
const KEEP_CLOSED = 5

export interface RecorderOptions {
  author: string
  docId: string
  isOnline?: () => boolean
  storage?: NoteStorage | null
}

export class Recorder {
  readonly doc: Y.Doc
  readonly author: string
  isOnline: () => boolean
  open: OpenNote | null = null

  private readonly storage: NoteStorage | null
  private readonly slot: string
  private readonly seen: Record<string, number> = {}
  private nextNumber = 0
  private closed: Note[] = []
  /** True until the transaction that opened the note has finished. */
  private justOpened = false

  constructor(doc: Y.Doc, { author, docId, isOnline = () => false, storage = null }: RecorderOptions) {
    this.doc = doc
    this.author = author
    this.isOnline = isOnline
    this.storage = storage
    this.slot = `open-note:${docId}`

    const notes = notesOf(doc)
    const count = (note: Note) => {
      this.seen[note.client] = Math.max(this.seen[note.client] ?? 0, note.n + 1)
    }
    notes.forEach(count)
    notes.observe((event) => {
      for (const key of event.keysChanged) {
        const note = notes.get(key)
        if (note) count(note)
      }
    })

    doc.on('beforeTransaction', (tr: Y.Transaction) => {
      if (!isOwnEdit(tr) || this.open) return
      this.open = this.blank()
      this.justOpened = true
    })
    doc.on('afterTransaction', (tr: Y.Transaction) => {
      if (isOwnEdit(tr)) this.collect(tr)
    })
  }

  /** Call before applying remote changes, before sending anything, and before the online state changes. */
  closeNote(): void {
    const open = this.open
    if (!open) return
    this.open = null
    const to = this.clock()
    if (to > open.from || open.dels.length) {
      const note = { ...open, to }
      this.nextNumber++
      this.closed = [...this.closed, note].slice(-KEEP_CLOSED)
      this.write(note)
    }
    this.keep()
  }

  /**
   * Finishes notes left by a crash or reload, under their old client ID. That is the open one, and any closed
   * so late that the text was saved but its note was not. Text without a note could never clash.
   * Call once, after the local store has loaded and before editing or syncing.
   */
  recover(): boolean {
    const raw = this.storage?.getItem(this.slot)
    if (!raw) return false
    const kept = JSON.parse(raw) as Partial<Kept>
    const candidates = [...(kept.closed ?? []), ...(kept.open ? [kept.open] : [])]
    let recovered = false
    this.closed = []
    for (const candidate of candidates) {
      const known = notesOf(this.doc).get(noteKey(candidate))
      const note = known ?? this.savedPart(candidate)
      if (!note) continue
      this.closed.push(note)
      if (known) continue
      this.write(note)
      recovered = true
    }
    this.closed = this.closed.slice(-KEEP_CLOSED)
    this.keep()
    return recovered
  }

  /** The note, without anything typed or deleted that never reached the local store. */
  private savedPart(note: OpenNote & { to?: number }): Note | null {
    const saved = Math.max(note.from, Y.getState(this.doc.store, note.client))
    const to = Math.min(note.to ?? saved, saved)
    const dels = note.dels.flatMap(([client, clock, length]) => {
      const runs: DeletedRun[] = []
      for (let c = clock; c < clock + length; c++) {
        if (!this.isDeleted(client, c)) continue
        const last = runs.at(-1)
        if (last && last[1] + last[2] === c) last[2]++
        else runs.push([client, c, 1])
      }
      return runs
    })
    return to > note.from || dels.length ? { ...note, dels, to } : null
  }

  private keep(): void {
    const kept: Kept = { closed: this.closed, open: this.open }
    this.storage?.setItem(this.slot, JSON.stringify(kept))
  }

  /**
   * Settles a clash with a chosen text. `find` looks the clash up again, as it may have changed or gone.
   * Signs first, then writes the text and its note in one transaction.
   */
  async pick(find: () => Promise<Clash | undefined>, value: string, owner: Owner): Promise<boolean> {
    for (let tries = 0; tries < 5; tries++) {
      this.closeNote()
      const clash = await find()
      if (!clash) return false
      if (this.open) continue
      const { from, len } = clash.visible
      const note: Note = {
        ...this.blank(),
        to: this.clock() + value.length,
        dels: visibleRuns(this.doc, from, len),
        pub: owner.pub,
      }
      const before = fingerprint(this.doc)
      note.sig = await signPick(owner, note, value)
      if (this.open || fingerprint(this.doc) !== before) continue // something changed while signing
      this.nextNumber++
      this.doc.transact(() => {
        textOf(this.doc).delete(from, len)
        textOf(this.doc).insert(from, value)
        notesOf(this.doc).set(noteKey(note), note)
      }, PICK)
      return true
    }
    return false
  }

  private collect(tr: Y.Transaction): void {
    if (!this.open) return
    if (this.justOpened && this.clock() === this.open.from && !tr.deleteSet.clients.size) {
      this.open = null // nothing was edited
      return
    }
    this.justOpened = false
    for (const [client, runs] of tr.deleteSet.clients) {
      for (const run of runs) this.open.dels.push([client, run.clock, run.len])
    }
    this.keep()
  }

  private blank(): OpenNote {
    return {
      author: this.author,
      client: this.doc.clientID,
      n: this.nextNumber,
      seen: { ...this.seen },
      from: this.clock(),
      sv: Object.fromEntries(Y.decodeStateVector(Y.encodeStateVector(this.doc))),
      dels: [],
      online: this.isOnline(),
    }
  }

  private write(note: Note): void {
    this.doc.transact(() => notesOf(this.doc).set(noteKey(note), note), NOTE)
  }

  private clock(): number {
    return Y.getState(this.doc.store, this.doc.clientID)
  }

  private isDeleted(client: number, clock: number): boolean {
    if (Y.getState(this.doc.store, client) <= clock) return false
    return Y.getItem(this.doc.store, Y.createID(client, clock)).deleted
  }
}

/** Changes whenever the document does. */
function fingerprint(doc: Y.Doc): string {
  const state = [...Y.decodeStateVector(Y.encodeStateVector(doc))].sort((x, y) => x[0] - y[0])
  return JSON.stringify(state) + textOf(doc).toString()
}

/** The IDs of the visible characters in a range. */
function visibleRuns(doc: Y.Doc, from: number, length: number): DeletedRun[] {
  const runs: DeletedRun[] = []
  let at = 0
  for (let item = textOf(doc)._start; item && at < from + length; item = item.right) {
    if (item.deleted || !item.countable) continue
    const start = Math.max(from, at)
    const end = Math.min(from + length, at + item.length)
    if (start < end) runs.push([item.id.client, item.id.clock + start - at, end - start])
    at += item.length
  }
  return runs
}

const isOwnEdit = (tr: Y.Transaction): boolean => tr.local && tr.origin !== NOTE && tr.origin !== PICK
