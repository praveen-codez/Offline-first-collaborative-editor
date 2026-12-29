// What the owner or a co-owner has yet to look at: everything others added or removed since they last kept it.
//
// Nothing about it is shared. A device remembers a moment, as a commit does, and the pieces kept since then. The rest
// follows from the text and its notes. Undoing a change is an ordinary edit, so it syncs and can clash like any other.
import * as Y from 'yjs'
import { charactersOf, type CanSettle, type Clash } from './clashes.ts'
import { isThere, sameLook, withFormat } from './commits.ts'
import { notesInOrder, textOf, type DeletedRun, type Note } from './doc.ts'
import type { Attributes } from './format.ts'

/** One stretch of a change. A removed one lies between two characters, so it starts and ends at the same place. */
export interface Part {
  kind: 'added' | 'removed'
  text: string
  from: number // in the text as it is now
  to: number
  runs: DeletedRun[]
  pieces: Piece[]
}
/** Characters with nothing between them, not even deleted ones, that look the same. */
interface Piece {
  at: number // in the text as it is now
  order: number // among all characters ever typed
  text: string
  look: Attributes // to put removed text back as it was
}
/** What one person did in one place, such as "red" becoming "blue". */
export interface ReviewItem {
  id: string // the same for as long as the change is the same
  author: string
  offline: boolean
  parts: Part[]
}

const NOBODY = 'Someone' // text without a note, which the app itself never writes

/** Characters by client and clock. */
class Runs {
  private readonly byClient = new Map<number, [from: number, to: number][]>()
  constructor(runs: DeletedRun[] = []) {
    this.add(runs)
  }
  add(runs: DeletedRun[]): void {
    for (const [client, clock, length] of runs) {
      const all = [...(this.byClient.get(client) ?? []), [clock, clock + length] as [number, number]].sort((x, y) => x[0] - y[0])
      const joined: [number, number][] = []
      for (const [from, to] of all) {
        const last = joined.at(-1)
        if (last && from <= last[1]) last[1] = Math.max(last[1], to)
        else joined.push([from, to])
      }
      this.byClient.set(client, joined)
    }
  }
  has(client: number, clock: number): boolean {
    return !!this.byClient.get(client)?.some(([from, to]) => from <= clock && clock < to)
  }
  get list(): DeletedRun[] {
    return [...this.byClient].flatMap(([client, runs]) => runs.map(([from, to]): DeletedRun => [client, from, to - from]))
  }
}

/** What this device has seen and kept. */
export class Reviewed {
  private moment: Y.Snapshot
  private readonly added: Runs // kept, though it was not there at that moment
  private readonly removed: Runs // gone, and that is fine
  /** This person's own client IDs since that moment. Names prove nothing, as anybody can use the owner's. */
  private readonly mine: Set<number>

  private constructor(moment: Y.Snapshot, added: DeletedRun[], removed: DeletedRun[], mine: number[]) {
    this.moment = moment
    this.added = new Runs(added)
    this.removed = new Runs(removed)
    this.mine = new Set(mine)
  }

  /** Everything up to now counts as seen. */
  static upToNow(doc: Y.Doc): Reviewed {
    return new Reviewed(Y.snapshot(doc), [], [], [doc.clientID])
  }
  /** Null if there is nothing to read, or it is damaged. */
  static read(stored: string | null, doc: Y.Doc): Reviewed | null {
    try {
      const { moment, added, removed, mine } = JSON.parse(stored!) as { moment: string; added: DeletedRun[]; removed: DeletedRun[]; mine: number[] }
      return new Reviewed(Y.decodeSnapshot(Uint8Array.from(atob(moment), (c) => c.charCodeAt(0))), added, removed, [...mine, doc.clientID])
    } catch {
      return null
    }
  }
  toString(): string {
    const moment = btoa([...Y.encodeSnapshot(this.moment)].map((byte) => String.fromCharCode(byte)).join(''))
    return JSON.stringify({ moment, added: this.added.list, removed: this.removed.list, mine: [...this.mine] })
  }

  keep(items: ReviewItem[]): void {
    for (const { kind, runs } of items.flatMap(({ parts }) => parts)) this[kind].add(runs)
  }
  /** Keeps what one transaction did, such as a merge that was looked at in its own window. */
  keepAllOf({ beforeState, afterState, deleteSet }: Y.Transaction): void {
    this.added.add([...afterState].map(([client, to]): DeletedRun => [client, beforeState.get(client) ?? 0, to - (beforeState.get(client) ?? 0)]).filter(([, , length]) => length > 0))
    this.removed.add([...deleteSet.clients].flatMap(([client, runs]) => runs.map(({ clock, len }): DeletedRun => [client, clock, len])))
  }

  /**
   * Everything still to look at, in the order of the text. An open clash is left out: its cards show what happened.
   * So is whatever a pick decided, as somebody who may do that has looked at it. `clashes` must be of this very moment.
   */
  changes(doc: Y.Doc, settles: CanSettle, clashes: Clash[]): ReviewItem[] {
    const notes = new NoteIndex(doc)
    const clashing = new Runs(clashes.flatMap(charactersOf))
    const items: ReviewItem[] = []
    let place: Found[] = []
    let picks: Note[] = []
    const finishPlace = () => {
      const textOfAll = (kind: Part['kind']) => place.map((found) => (found.kind === kind ? found.ch : '')).join('')
      const same = textOfAll('added') === textOfAll('removed') // such as what another co-owner has already undone
      // A pick that only deletes leaves nothing behind. If words are left, it only took away a second copy of them.
      const decided = picks.filter(({ from, to }) => to > from || !textOfAll('added'))
      const open = same ? [] : place.filter((found) => !decided.some((pick) => sawIt(pick, found)))
      for (const client of new Set(open.map(({ by }) => by))) items.push(itemOf(open.filter(({ by }) => by === client)))
      place = []
      picks = []
    }
    let look: Attributes = {} // as it was at the moment
    let at = 0
    let order = 0
    for (let item = textOf(doc)._start; item; item = item.right) {
      const { client, clock } = item.id
      if (item.content instanceof Y.ContentFormat && isThere(item, clock, this.moment)) look = withFormat(look, item.content)
      if (!(item.content instanceof Y.ContentString)) continue
      const { str } = item.content
      for (let k = 0; k < str.length; k++, order++) {
        const char = { ch: str[k]!, client, clock: clock + k, at, order, look }
        const wasThere = isThere(item, char.clock, this.moment)
        const isNew = (this.moment.sv.get(client) ?? 0) <= char.clock
        const known = wasThere || (isNew && this.mine.has(client)) || this.added.has(client, char.clock)
        const typist = isNew ? notes.typistOf(client, char.clock) : undefined
        if (!item.deleted) {
          if (typist && settles(typist)) picks.push(typist)
          else if (known) finishPlace()
          else if (!clashing.has(client, char.clock)) place.push({ ...char, kind: 'added', by: client, notes: typist ? [typist] : [] })
          at++
          continue
        }
        if (clashing.has(client, char.clock)) continue
        const deleters = notes.deletersOf(client, char.clock)
        const deciders = deleters.filter(settles)
        picks.push(...deciders)
        if (!known || deciders.length || this.removed.has(client, char.clock) || deleters.some((note) => this.mine.has(note.client))) continue
        place.push({ ...char, kind: 'removed', by: deleters[0]?.client ?? -1, notes: deleters })
      }
    }
    finishPlace()
    return items
  }

  /** Once nothing is left to look at, one new moment says the same as all the pieces. */
  tidy(doc: Y.Doc): boolean {
    if (!this.added.list.length && !this.removed.list.length && this.mine.size === 1) return false
    const { moment, added, removed, mine } = Reviewed.upToNow(doc)
    Object.assign(this, { moment, added, removed, mine })
    return true
  }
}

/** Takes changes back: what was added goes, and what was removed is typed again. The items must be of this very moment. */
export function undoChanges(text: Y.Text, items: ReviewItem[]): void {
  const pieces = items.flatMap(({ parts }) => parts).flatMap(({ kind, pieces }) => pieces.map((piece) => ({ kind, ...piece })))
  pieces.sort((x, y) => y.order - x.order) // from the end, so that the places of the others stay right
  for (const { kind, at, text: words, look } of pieces) {
    if (kind === 'added') text.delete(at, words.length)
    else text.insert(at, words, { ...look })
  }
}

interface Found {
  kind: Part['kind']
  ch: string
  client: number
  clock: number
  at: number
  order: number
  look: Attributes
  by: number // the client that did it
  notes: Note[]
}

/** Whether a pick was made by somebody who had this change on their screen. */
const sawIt = (pick: Note, { kind, client, clock, notes }: Found): boolean =>
  kind === 'added' ? (pick.sv[client] ?? 0) > clock : notes.some((note) => (pick.seen[note.client] ?? 0) > note.n)

function itemOf(found: Found[]): ReviewItem {
  const parts: Part[] = []
  for (const { kind, ch, client, clock, at, order, look } of found) {
    let part = parts.at(-1)
    if (part?.kind !== kind || part.to !== at) parts.push((part = { kind, text: '', from: at, to: at, runs: [], pieces: [] }))
    part.text += ch
    if (kind === 'added') part.to = at + 1
    const run = part.runs.at(-1)
    if (run && run[0] === client && run[1] + run[2] === clock) run[2]++
    else part.runs.push([client, clock, 1])
    const last = part.pieces.at(-1)
    // Whole pieces, as half an emoji cannot be inserted by itself.
    if (last && last.order + last.text.length === order && sameLook(last.look, look)) last.text += ch
    else part.pieces.push({ at, order, text: ch, look })
  }
  const notes = found.flatMap((one) => one.notes)
  return { id: JSON.stringify(parts.map(({ kind, runs }) => [kind, runs])), author: notes[0]?.author ?? NOBODY, offline: notes.some(({ online }) => !online), parts }
}

/** Who typed and who deleted a character, by client and clock. */
class NoteIndex {
  private readonly typed = new Map<number, Note[]>()
  private readonly deleted = new Map<number, Note[][]>()
  constructor(doc: Y.Doc) {
    for (const note of notesInOrder(doc)) {
      const own = listOf(this.typed, note.client)
      for (let clock = note.from; clock < note.to; clock++) own[clock] = note
      for (const [client, from, length] of note.dels) {
        const theirs = listOf(this.deleted, client)
        for (let clock = from; clock < from + length; clock++) (theirs[clock] ??= []).push(note)
      }
    }
  }
  typistOf(client: number, clock: number): Note | undefined {
    return this.typed.get(client)?.[clock]
  }
  deletersOf(client: number, clock: number): Note[] {
    return this.deleted.get(client)?.[clock] ?? []
  }
}
function listOf<T>(map: Map<number, T[]>, key: number): T[] {
  let list = map.get(key)
  if (!list) map.set(key, (list = []))
  return list
}
