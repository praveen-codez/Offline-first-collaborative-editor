// Edit recorder. One note = one person's edits between two moments of sending or receiving.
import * as Y from 'yjs'
import { MAIN, placeOf, type BranchId } from './branches.ts'
import type { Clash } from './clashes.ts'
import { noteKey, notesOf, textOf, type DeletedRun, type Note } from './doc.ts'
import { attributesAt, runsOf } from './format.ts'
import { signPick, type Signer } from './owner.ts'

/** Transaction origins the recorder writes itself, and so must not record. */
export const NOTE = 'note'
export const PICK = 'pick'

/** Must be synchronous, like localStorage, so a crash cannot lose the unfinished note. */
export interface NoteStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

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
  branch?: BranchId
  isOnline?: () => boolean
  storage?: NoteStorage | null
}

export class Recorder {
  readonly doc: Y.Doc
  readonly author: string
  readonly branch: BranchId
  isOnline: () => boolean
  /** False while changes from others are applied but the clashes they cause are not on screen yet. */
  isAware: () => boolean = () => true
  open: OpenNote | null = null

  private readonly storage: NoteStorage | null
  private readonly slot: string
  private readonly seen: Record<string, number> = {}
  private nextNumber = 0
  private closed: Note[] = []
  /** True until the transaction that opened the note has finished. */
  private justOpened = false

  constructor(doc: Y.Doc, { author, docId, branch = MAIN, isOnline = () => false, storage = null }: RecorderOptions) {
    this.doc = doc
    this.author = author
    this.branch = branch
    this.isOnline = isOnline
    this.storage = storage
    this.slot = `open-note:${placeOf(docId, branch)}`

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
      if (!this.isAware()) this.open.unaware = true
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

  /** Makes an edit that takes somebody's change back, with a note of its own that says so. */
  undoing(author: string, work: () => void): void {
    this.closeNote()
    work()
    if (this.open) this.open.undid = author
    this.closeNote()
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

  /** Settles a clash with a chosen text. `find` looks the clash up again, as it may have changed or gone. */
  pick(find: () => Promise<Clash | undefined>, value: string, signer: Signer): Promise<boolean> {
    return this.settle(find, signer, value, ({ visible, emptied }) =>
      value ? visibleRuns(this.doc, visible.from, visible.len) : (emptied ?? visibleRuns(this.doc, visible.from, visible.len)),
    )
  }

  /**
   * Settles a clash whose versions are all the same, by deleting the extra copies. It types nothing, so two of
   * the owner's devices can do it at the same moment without writing the text twice.
   */
  removeDuplicates(find: () => Promise<Clash | undefined>, signer: Signer): Promise<boolean> {
    return this.settle(find, signer, '', ({ duplicates }) => duplicates)
  }

  /** Signs first, then writes the text and its note in one transaction. */
  private async settle(
    find: () => Promise<Clash | undefined>,
    signer: Signer,
    value: string,
    toDelete: (clash: Clash) => DeletedRun[] | null,
  ): Promise<boolean> {
    for (let tries = 0; tries < 5; tries++) {
      this.closeNote()
      const clash = await find()
      if (!clash) return false
      if (this.open) continue
      const dels = toDelete(clash)
      if (!dels) return false
      const note: Note = { ...this.blank(), to: this.clock() + value.length, dels, pub: signer.pub }
      if (signer.grant) note.grant = signer.grant
      const before = fingerprint(this.doc)
      note.sig = await signPick(signer, note, value)
      if (this.open || fingerprint(this.doc) !== before) continue // something changed while signing
      this.nextNumber++
      this.doc.transact(() => {
        const text = textOf(this.doc)
        const places = placesOf(this.doc, dels) // read before the text moves
        if (value) {
          // Insert inside the old text, then delete around it. That holds the new text in place if someone is
          // typing right beside the clash at this moment.
          const inside = clash.visible.from + (middleOf(clash.merged) || edgeOf(text, clash))
          text.insert(inside, value)
          for (const [at, length] of places.reverse()) {
            const before = Math.max(0, Math.min(length, inside - at))
            if (before < length) text.delete(at + before + value.length, length - before)
            if (before) text.delete(at, before)
          }
        } else for (const [at, length] of places.reverse()) text.delete(at, length)
        notesOf(this.doc).set(noteKey(note), note)
      }, PICK)
      return true
    }
    return false
  }

  private collect(tr: Y.Transaction): void {
    if (!this.open) return
    const tidying = isTidying(tr)
    if (this.justOpened && this.clock() === this.open.from && (tidying || !tr.deleteSet.clients.size)) {
      this.open = null // nothing was edited
      return
    }
    if (tidying) return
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
      ...(this.branch && { branch: this.branch }),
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

/** A place inside a text, or 0 if it is a single character. Never between the two halves of an emoji. */
function middleOf(text: string): number {
  for (let i = 1; i < text.length; i++) if (!/[\udc00-\udfff]/.test(text[i]!)) return i
  return 0
}

/** Which side of a single character to insert on: after it if only that keeps its formatting. */
function edgeOf(text: Y.Text, { visible: { from, len } }: Clash): number {
  const look = (i: number) => (i < 0 ? '{}' : JSON.stringify(attributesAt(runsOf(text), i)))
  return len && look(from) !== look(from - 1) ? len : 0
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

/** Where the visible characters among these runs are in the current text, as [position, length]. */
export function placesOf(doc: Y.Doc, runs: DeletedRun[]): [number, number][] {
  const places: [number, number][] = []
  let at = 0
  for (let item = textOf(doc)._start; item; item = item.right) {
    if (item.deleted || !item.countable) continue
    const { client, clock } = item.id
    for (const [c, k, length] of runs) {
      if (c !== client) continue
      const start = Math.max(k, clock)
      const end = Math.min(k + length, clock + item.length)
      if (start < end) places.push([at + start - clock, end - start])
    }
    at += item.length
  }
  return places.sort((x, y) => x[0] - y[0])
}

const isOwnEdit = (tr: Y.Transaction): boolean => tr.local && tr.origin !== NOTE && tr.origin !== PICK

/**
 * After receiving formatted text, Yjs removes format markers that no longer do anything. Every device does the
 * same by itself. It is nobody's edit, so it gets no note and need not be sent.
 */
export function isTidying(tr: Y.Transaction): boolean {
  if (!tr.local || tr.origin !== null || !tr.deleteSet.clients.size) return false
  for (const [client, clock] of tr.afterState) if (clock !== (tr.beforeState.get(client) ?? 0)) return false
  let only = true
  Y.iterateDeletedStructs(tr, tr.deleteSet, (item) => {
    if (!(item instanceof Y.Item && item.content instanceof Y.ContentFormat)) only = false
  })
  return only
}
