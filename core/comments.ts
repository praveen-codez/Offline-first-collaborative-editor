// Comments and tasks. They are kept in the document, as entries that are only ever added, so they are written offline,
// travel with every change and come along in a merge. What a thread looks like is worked out on each device from
// those entries alone. No clock times are used for that: each entry names the newest ones its author had seen.
import * as Y from 'yjs'
import { textOf } from './doc.ts'
import { NOTE, type Recorder } from './recorder.ts'

export type EntryKind = 'comment' | 'reply' | 'close' | 'reopen' | 'assign' | 'edit' | 'remove'
const KINDS: readonly unknown[] = ['comment', 'reply', 'close', 'reopen', 'assign', 'edit', 'remove']
export const LONGEST_COMMENT = 2000
export const LONGEST_QUOTE = 1000
/** A shorter quote could be found again in a place that has nothing to do with it. */
const SHORTEST_FOUND = 8
const MOST_ASSIGNED = 10

export interface Who {
  id: string
  name: string // not verified, like names in the history
}
/** One character: Yjs client and clock. */
export type CharId = [client: number, clock: number]

/** What is stored. Entries are added and never changed. */
export interface Entry {
  kind: EntryKind
  by: string
  name: string
  time: number // only to be shown
  after: string[] // the newest entries of the thread that the author had seen
  thread?: string // the comment that started it; absent on that comment
  text?: string // comment, reply, edit
  target?: string // edit, remove: the comment or reply
  who?: Who[] // assign. Empty: nobody any more
  first?: CharId // comment: the words it is about
  last?: CharId
  quote?: string
  prev?: CharId // comment: the characters on either side of the words, absent at an end of the text
  next?: CharId
}

export interface Said {
  id: string
  by: string
  name: string
  time: number
  /** One, or several if the author changed it on two devices that could not see each other. */
  texts: string[]
  edited: boolean
  removed: boolean // show nothing of it
}

export interface Thread {
  id: string
  said: Said[] // the comment first, then the replies
  closed: boolean
  assigned: Who[]
  first: CharId
  last: CharId
  quote: string
  prev?: CharId
  next?: CharId
}

const storedIn = (doc: Y.Doc): Y.Map<Entry> => doc.getMap<Entry>('comments')

/* Writing */

function add(recorder: Recorder, who: Who, entry: Omit<Entry, 'by' | 'name' | 'time'>): string {
  recorder.closeNote() // it must come after the note for the words it is about
  const { doc } = recorder
  const id = `${doc.clientID}:${Y.getState(doc.store, doc.clientID)}`
  doc.transact(() => storedIn(doc).set(id, { ...entry, by: who.id, name: who.name, time: Date.now() }), NOTE)
  return id
}

/** Starts a thread about the words from `from` to `to` of the text. Null if there is nothing to say or point at. */
export function startThread(recorder: Recorder, who: Who, from: number, to: number, text: string): string | null {
  const letters = lettersOf(recorder.doc).filter(({ live }) => live)
  const words = letters.slice(from, to)
  if (!words.length || !text.trim()) return null
  const quote = words.map(({ ch }) => ch).join('').slice(0, LONGEST_QUOTE)
  return add(recorder, who, { kind: 'comment', after: [], text: text.slice(0, LONGEST_COMMENT), first: words[0]!.id, last: words.at(-1)!.id, quote, prev: letters[from - 1]?.id, next: letters[from + words.length]?.id })
}

export type Addition =
  | { kind: 'reply'; text: string }
  | { kind: 'close' | 'reopen' }
  | { kind: 'assign'; who: Who[] }
  | { kind: 'edit'; target: string; text: string }
  | { kind: 'remove'; target: string }

/** Adds to a thread. Null if there is no such thread. */
export function addToThread(recorder: Recorder, who: Who, thread: string, addition: Addition): string | null {
  const entries = entriesOf(recorder.doc)
  if (entries.get(thread)?.kind !== 'comment') return null
  const own = [...entries].filter(([id, entry]) => id === thread || entry.thread === thread)
  const seen = new Set(own.flatMap(([, entry]) => entry.after))
  const after = own.flatMap(([id]) => (seen.has(id) ? [] : [id]))
  const cut = 'text' in addition ? { ...addition, text: addition.text.slice(0, LONGEST_COMMENT) } : addition
  return add(recorder, who, { ...cut, thread, after })
}

/* Reading */

const isString = (value: unknown, most = 200): value is string => typeof value === 'string' && value.length <= most
const isCharId = (value: unknown): value is CharId => Array.isArray(value) && value.length === 2 && value.every((n) => Number.isSafeInteger(n) && n >= 0)
const isWho = (value: unknown): value is Who => !!value && isString((value as Who).id) && isString((value as Who).name)

/** Entries come from other people, so everything in them is checked. */
function readEntry(stored: Partial<Entry> | null | undefined): Entry | null {
  const { kind, by, name, time, after, thread, text, target, who, first, last, quote, prev, next } = stored ?? {}
  if (!KINDS.includes(kind) || !isString(by) || !isString(name) || !Number.isFinite(time)) return null
  if (!Array.isArray(after) || !after.every((id) => isString(id))) return null
  const entry: Entry = { kind: kind!, by, name, time: time!, after }
  if (kind === 'comment') {
    if (!isString(text, LONGEST_COMMENT) || !isCharId(first) || !isCharId(last) || !isString(quote, LONGEST_QUOTE)) return null
    return { ...entry, text, first, last, quote, ...(isCharId(prev) && { prev }), ...(isCharId(next) && { next }) }
  }
  if (!isString(thread)) return null
  entry.thread = thread
  if (kind === 'reply' || kind === 'edit') {
    if (!isString(text, LONGEST_COMMENT)) return null
    entry.text = text
  }
  if (kind === 'edit' || kind === 'remove') {
    if (!isString(target)) return null
    entry.target = target
  }
  if (kind === 'assign') {
    if (!Array.isArray(who) || who.length > MOST_ASSIGNED || !who.every(isWho)) return null
    entry.who = who.map(({ id, name }) => ({ id, name }))
  }
  return entry
}

function entriesOf(doc: Y.Doc): Map<string, Entry> {
  const found = new Map<string, Entry>()
  storedIn(doc).forEach((stored, id) => {
    const entry = readEntry(stored)
    if (entry) found.set(id, entry)
  })
  return found
}

/**
 * Every thread, in the same order on every device. `mayRemoveAny` says who may remove other people's comments;
 * everybody may remove and edit their own.
 */
export function threadsOf(doc: Y.Doc, mayRemoveAny: (by: string) => boolean = () => false): Thread[] {
  const entries = entriesOf(doc)
  // Everything each entry's author had seen, directly or through another entry.
  const seen = new Map<string, Set<string>>()
  const seenBy = (id: string): Set<string> => {
    let known = seen.get(id)
    if (known) return known
    seen.set(id, (known = new Set())) // set first, so that a made-up circle ends
    for (const before of entries.get(id)?.after ?? []) {
      if (!entries.has(before)) continue
      known.add(before)
      for (const earlier of seenBy(before)) known.add(earlier)
    }
    return known
  }
  /** Those that no other one of the list had seen. */
  const newestOf = (ids: string[]) => ids.filter((id) => !ids.some((other) => other !== id && seenBy(other).has(id)))
  const inOrder = [...entries.keys()].sort((x, y) => seenBy(x).size - seenBy(y).size || (x < y ? -1 : 1))

  const threads: Thread[] = []
  for (const id of inOrder) {
    const start = entries.get(id)!
    if (start.kind !== 'comment') continue
    const own = inOrder.filter((other) => other === id || (entries.get(other)!.thread === id && entries.get(other)!.kind !== 'comment'))
    const ofKind = (...kinds: EntryKind[]) => own.filter((other) => kinds.includes(entries.get(other)!.kind))
    const said = ofKind('comment', 'reply').map((one): Said => {
      const { by, name, time, text } = entries.get(one)!
      const about = (kind: EntryKind) => ofKind(kind).filter((other) => entries.get(other)!.target === one)
      const removed = about('remove').some((other) => entries.get(other)!.by === by || mayRemoveAny(entries.get(other)!.by))
      const edits = newestOf(about('edit').filter((other) => entries.get(other)!.by === by))
      const texts = removed ? [] : edits.length ? [...new Set(edits.map((other) => entries.get(other)!.text!))] : [text!]
      return { id: one, by, name, time, texts, edited: edits.length > 0, removed }
    })
    if (said.every(({ removed }) => removed)) continue
    // A reply that whoever closed it had not seen keeps the thread open, and so does one written after.
    const closed = newestOf(ofKind('comment', 'reply', 'close', 'reopen')).every((other) => entries.get(other)!.kind === 'close')
    // Two people who chose without seeing each other's choice: both are named until somebody chooses again.
    const assigned = new Map(newestOf(ofKind('assign')).flatMap((other) => entries.get(other)!.who!).map((who) => [who.id, who]))
    threads.push({ id, said, closed, assigned: [...assigned.values()].sort((x, y) => (x.id < y.id ? -1 : 1)), first: start.first!, last: start.last!, quote: start.quote!, prev: start.prev, next: start.next })
  }
  return threads
}

/* Where a thread's words are */

interface Letter {
  id: CharId
  ch: string
  live: boolean
}

/** Every character ever typed, in document order. */
function lettersOf(doc: Y.Doc): Letter[] {
  const letters: Letter[] = []
  for (let item = textOf(doc)._start; item; item = item.right) {
    if (!(item.content instanceof Y.ContentString)) continue
    const { client, clock } = item.id
    const { str } = item.content
    for (let k = 0; k < str.length; k++) letters.push({ id: [client, clock + k], ch: str[k]!, live: !item.deleted })
  }
  return letters
}

export interface Place {
  from: number
  to: number
}

/**
 * Where each thread's words are in the text now. Words typed between its ends belong to it. So does what replaced one
 * end, such as a version the owner picked, while some of the original words are left. If none are left between the
 * ends, the quoted words are looked for. Null: they are gone.
 */
export function placesOfThreads(doc: Y.Doc, threads: readonly Thread[]): Map<string, Place | null> {
  const letters = lettersOf(doc)
  const before: number[] = [] // live characters before each character
  const at = new Map<string, number>()
  let text = ''
  letters.forEach(({ id, ch, live }, i) => {
    before.push(text.length)
    at.set(`${id[0]}:${id[1]}`, i)
    if (live) text += ch
  })
  const indexOf = (id: CharId | undefined) => (id ? at.get(`${id[0]}:${id[1]}`) : undefined)
  return new Map(threads.map(({ id, first, last, quote, prev, next }) => {
    const start = indexOf(first)
    const end = indexOf(last)
    if (start !== undefined && end !== undefined) {
      let from = before[start]!
      let to = before[end + 1] ?? text.length
      if (to > from) {
        // An end that was deleted reaches to the neighbour, as what was typed in its place lies beyond the old end.
        const beside = indexOf(prev)
        if (!letters[start]!.live) from = beside === undefined ? (prev ? from : 0) : (before[beside + 1] ?? text.length)
        const beyond = indexOf(next)
        if (!letters[end]!.live) to = beyond === undefined ? (next ? to : text.length) : before[beyond]!
        return [id, { from, to }]
      }
    }
    const found = text.indexOf(quote)
    const once = quote.length >= SHORTEST_FOUND && found >= 0 && text.indexOf(quote, found + 1) < 0
    return [id, once ? { from: found, to: found + quote.length } : null]
  }))
}
