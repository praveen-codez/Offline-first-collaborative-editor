// Everything anybody typed or removed, worked out from the document alone, so it is the same on every device
// and works offline. Nothing is ever deleted from it, so versions the owner did not pick stay here.
import * as Y from 'yjs'
import { noteKey, notesInOrder, textOf, type Note } from './doc.ts'

export interface HistoryEntry {
  key: string // of its first note
  author: string
  online: boolean
  settled: boolean // the owner settled a clash with it
  formatted: boolean // it only changed how text looks
  /** What was typed, including anything deleted since. One item for each separate place. */
  typed: string[]
  /** What was removed, and who had typed it. One item for each separate place and author. */
  removed: { author: string; text: string }[]
}

/** Notes shown as one entry. */
interface Group {
  notes: Note[]
  settled: boolean
  formatted: boolean
}

interface Char {
  ch: string
  client: number
  clock: number
  typist: Group | undefined
  removedBy: Group[]
}

/**
 * Oldest first: each entry comes after everything its author had seen. Edits made without seeing each other
 * have no true order, so they get a fixed one. No clock times are used, as people's clocks can be wrong.
 *
 * Typing is sent at every pause. With `join`, notes that one person made in a row become one entry.
 */
export function historyOf(doc: Y.Doc, settles: (note: Note) => boolean, join = true): HistoryEntry[] {
  const groups = groupNotes(notesInOrder(doc), settles, formattingOnly(doc), join)
  const chars = readCharacters(doc, groups)
  const entries = new Map<Group, HistoryEntry>()
  for (const group of groups) {
    const { author, online } = group.notes[0]!
    entries.set(group, { key: noteKey(group.notes[0]!), author, online, settled: group.settled, formatted: group.formatted, typed: [], removed: [] })
  }

  /** Whether the author saw anything between two characters. Text added there later does not count. */
  const apart = (group: Group, from: number, to: number): boolean => {
    for (let i = from + 1; i < to; i++) if (sawUntouched(group, chars[i]!)) return true
    return false
  }
  const lastTyped = new Map<Group, number>()
  const lastRemoved = new Map<Group, number>()
  chars.forEach(({ ch, typist, removedBy }, i) => {
    if (typist) {
      const { typed } = entries.get(typist)!
      if (typed.length && !apart(typist, lastTyped.get(typist)!, i)) typed[typed.length - 1] += ch
      else typed.push(ch)
      lastTyped.set(typist, i)
    }
    for (const group of removedBy) {
      const { removed } = entries.get(group)!
      const author = typist?.notes[0]!.author ?? 'Someone'
      const last = removed.at(-1)
      if (last?.author === author && !apart(group, lastRemoved.get(group)!, i)) last.text += ch
      else removed.push({ author, text: ch })
      lastRemoved.set(group, i)
    }
  })
  return [...entries.values()]
}

/** Says which notes only changed how text looks. Formatting is kept in markers between the letters. */
function formattingOnly(doc: Y.Doc): (note: Note) => boolean {
  const LETTER = 1
  const MARKER = 2
  const kinds = new Map<number, number[]>() // the index is the clock, with gaps
  let formatted = false
  for (let item = textOf(doc)._start; item; item = item.right) {
    const { client, clock } = item.id
    const isMarker = item.content instanceof Y.ContentFormat
    formatted ||= isMarker
    const own = kinds.get(client) ?? []
    kinds.set(client, own)
    for (let k = 0; k < item.length; k++) own[clock + k] = isMarker ? MARKER : LETTER
  }
  if (!formatted) return () => false
  return ({ client, from, to, dels }) => {
    let marked = false
    for (const [typist, clock, length] of [[client, from, to - from] as const, ...dels]) {
      for (let c = clock; c < clock + length; c++) {
        const kind = kinds.get(typist)?.[c]
        if (kind === LETTER) return false
        if (kind === MARKER) marked = true
      }
    }
    return marked
  }
}

function groupNotes(
  notes: Note[],
  settles: (note: Note) => boolean,
  formats: (note: Note) => boolean,
  join: boolean,
): Group[] {
  const groups: Group[] = []
  for (const note of notes) {
    const settled = settles(note)
    const formatted = formats(note)
    const last = groups.at(-1)
    const before = last?.notes.at(-1)
    const alike = last && !settled && !last.settled && formatted === last.formatted
    if (join && alike && before?.client === note.client && before.online === note.online) {
      last.notes.push(note)
    } else groups.push({ notes: [note], settled, formatted })
  }
  return groups
}

/** Every character ever typed, in document order, with who typed and removed it. */
function readCharacters(doc: Y.Doc, groups: Group[]): Char[] {
  const chars: Char[] = []
  const byClient = new Map<number, Char[]>() // the index is the clock, with gaps
  for (let item = textOf(doc)._start; item; item = item.right) {
    if (!(item.content instanceof Y.ContentString)) continue
    const { client, clock } = item.id
    const own = byClient.get(client) ?? []
    byClient.set(client, own)
    for (let k = 0; k < item.content.str.length; k++) {
      const char: Char = { ch: item.content.str[k]!, client, clock: clock + k, typist: undefined, removedBy: [] }
      own[clock + k] = char
      chars.push(char)
    }
  }
  for (const group of groups) {
    for (const note of group.notes) {
      for (let clock = note.from; clock < note.to; clock++) {
        const char = byClient.get(note.client)?.[clock]
        if (char) char.typist = group
      }
      for (const [client, clock, length] of note.dels) {
        for (let c = clock; c < clock + length; c++) {
          const char = byClient.get(client)?.[c]
          if (char && !char.removedBy.includes(group)) char.removedBy.push(group)
        }
      }
    }
  }
  return chars
}

/** Whether a group's author could see a character that the group neither typed nor removed. */
function sawUntouched(group: Group, char: Char): boolean {
  if (char.typist === group || char.removedBy.includes(group)) return false
  const { sv, seen } = group.notes.at(-1)!
  if ((sv[char.client] ?? 0) <= char.clock) return false
  return !char.removedBy.some(({ notes: [first] }) => (seen[first!.client] ?? 0) > first!.n)
}
