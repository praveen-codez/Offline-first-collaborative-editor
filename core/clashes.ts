// Clash finder. Pure: the same document gives the same clashes on every device.
//
// A clash = edits in the same place where neither author had received the other's, at least one of them
// made offline. An edit is judged by what its author could see then, not by what is known now.
//
// Once open, a clash stays open until a note that may settle it. Someone who edits it further, even online,
// only changes their own version.
//
// It works on characters, including deleted ones, in document order. A character's "clock" is its number
// within the client that typed it. No clock times are used anywhere.
import * as Y from 'yjs'
import { noteKey, notesOf, textOf, type Note } from './doc.ts'

export interface Clash {
  versions: { author: string; note: string; text: string }[] // text '' means deleted
  merged: string // what the document holds there now
  visible: { from: number; len: number } // range in the current text
}

/** Says whether a note may close an open clash. Today: a valid owner pick. See policy.ts. */
export type CanSettle = (note: Note) => boolean

interface Edit extends Note {
  seenTotal: number
  settles: boolean
  deleted: number[] // positions of the characters it deleted
}

interface Char {
  ch: string
  client: number
  clock: number
  live: boolean
  deletedBy: Edit[]
}

/**
 * Positions `a` to `z`, inclusive. Ends may lie halfway between two characters: text typed between two
 * words reaches as far as the gap on each side, so that edits which touch count as the same place.
 */
interface Range {
  a: number
  z: number
}

/** One place that one edit changed. */
interface Version extends Range {
  edit: Edit
  replacedBy: (Range & { edit: Edit })[] // the parts that later edits took over
  hasDeletions: boolean
  contested: boolean // made inside an open clash, without settling it
}

/** What is left of a version after later edits took over parts of it. */
interface Piece extends Range {
  edit: Edit
  version: Version
}

const WORD = /[\p{L}\p{N}\p{M}_'’]/u

export function findClashes(doc: Y.Doc, canSettle: CanSettle): Clash[] {
  const { chars, positions } = readCharacters(doc)
  const edits = readEdits(doc, canSettle)
  for (const edit of edits) {
    for (const [client, clock, length] of edit.dels) {
      for (let c = clock; c < clock + length; c++) {
        const i = positions.get(client)?.[c]
        if (i === undefined) continue
        chars[i]!.deletedBy.push(edit)
        edit.deleted.push(i)
      }
    }
  }

  const inWord = (i: number) => WORD.test(chars[i]!.ch)
  const exists = (i: number) => i >= 0 && i < chars.length

  // What an edit's author saw.
  const before = (edit: Edit, i: number): boolean => {
    const char = chars[i]!
    if ((edit.sv[char.client] ?? 0) <= char.clock) return false
    return !char.deletedBy.some((other) => other !== edit && hadReceived(edit, other))
  }
  const typed = (edit: Edit, i: number): boolean => {
    const { client, clock } = chars[i]!
    return client === edit.client && clock >= edit.from && clock < edit.to
  }
  const after = (edit: Edit, i: number): boolean =>
    (before(edit, i) || typed(edit, i)) && !chars[i]!.deletedBy.includes(edit)

  /** The next position in a direction that the author could see. May run off either end. */
  const next = (visible: typeof before, edit: Edit, i: number, direction: 1 | -1): number => {
    do i += direction
    while (exists(i) && !visible(edit, i))
    return i
  }
  /** The end of the word around `i`, as the author saw it before editing. */
  const wordEnd = (edit: Edit, i: number, direction: 1 | -1): number => {
    for (;;) {
      const j = next(before, edit, i, direction)
      if (!exists(j) || !inWord(j)) return i
      i = j
    }
  }

  /** The places an edit changed, widened to whole words. */
  function placesChanged(edit: Edit): Range[] {
    const places: Range[] = []
    for (const i of edit.deleted) {
      if (!before(edit, i)) continue
      places.push(inWord(i) ? { a: wordEnd(edit, i, -1), z: wordEnd(edit, i, 1) } : { a: i, z: i })
    }
    const own = positions.get(edit.client) ?? []
    for (let clock = edit.from; clock < edit.to; clock++) {
      const i = own[clock]
      if (i === undefined || !after(edit, i)) continue
      const left = next(after, edit, i, -1)
      const right = next(after, edit, i, 1)
      const joins = (j: number) => exists(j) && !typed(edit, j) && inWord(j) && inWord(i)
      places.push({
        a: joins(left) ? wordEnd(edit, left, -1) : left + 0.5,
        z: joins(right) ? wordEnd(edit, right, 1) : right - 0.5,
      })
    }
    // Join places that overlap or sit side by side.
    places.sort((x, y) => x.a - y.a)
    const joined: Range[] = []
    for (const place of places) {
      const last = joined.at(-1)
      if (last && place.a <= last.z + 1) last.z = Math.max(last.z, place.z)
      else joined.push({ ...place })
    }
    return joined
  }

  const wholeRange = (pieces: Piece[]): Range => ({
    a: Math.max(0, Math.ceil(Math.min(...pieces.map((p) => p.a)))),
    z: Math.min(chars.length - 1, Math.floor(Math.max(...pieces.map((p) => p.z)))),
  })
  const textIn = ({ a, z }: Range, shown: (i: number) => boolean): string => {
    let text = ''
    for (let i = a; i <= z; i++) if (shown(i)) text += chars[i]!.ch
    return text
  }
  function isClash(pieces: Piece[], shown: (i: number) => boolean): boolean {
    const rivals = editsToShow(pieces)
    const keepsOpen = (edit: Edit) => !edit.online || pieces.some((p) => p.edit === edit && p.version.contested)
    if (rivals.length < 2 || !rivals.some(keepsOpen)) return false
    const range = wholeRange(pieces)
    const merged = textIn(range, shown)
    return rivals.some((edit) => textIn(range, (i) => after(edit, i)) !== merged)
  }

  // Go through the edits, oldest first, and let each take over what its author had seen.
  const versions: Version[] = []
  for (const edit of edits) {
    for (const place of placesChanged(edit)) {
      const { range, replaced } = whatItReplaces(edit, place)
      // If this was an open clash when the author edited it, only a settling note replaces everyone's
      // version. Anyone else replaces only their own.
      const wasOpen = !edit.settles && overlapping(replaced).some((group) => isClash(group, (i) => before(edit, i)))
      for (const piece of replaced) {
        if (!wasOpen || piece.edit.client === edit.client) piece.version.replacedBy.push({ edit, ...range })
      }
      const hasDeletions = edit.deleted.some((i) => i >= range.a && i <= range.z)
      versions.push({ edit, ...range, replacedBy: [], hasDeletions, contested: wasOpen })
    }
  }

  /** The versions this author could see at a place: received, and not already replaced by others received. */
  function whatItReplaces(edit: Edit, place: Range): { range: Range; replaced: Piece[] } {
    let { a, z } = place
    const hidden = (i: number) => !before(edit, i) && !typed(edit, i)
    const received = versions
      .filter((v) => v.edit !== edit && hadReceived(edit, v.edit))
      .flatMap((v) => remaining(v, (other) => hadReceived(edit, other)))
    let replaced: Piece[] = []
    for (let size = -1; size !== replaced.length; ) {
      size = replaced.length
      replaced = received.filter((piece) => piece.a <= z && a <= piece.z)
      // Spread over text already deleted for this author, but only as far as the replaced versions reach.
      const lowest = Math.min(a, ...replaced.map((piece) => piece.a))
      const highest = Math.max(z, ...replaced.map((piece) => piece.z))
      while (Math.ceil(a) - 1 >= lowest && hidden(Math.ceil(a) - 1)) a = Math.ceil(a) - 1
      while (Math.floor(z) + 1 <= highest && hidden(Math.floor(z) + 1)) z = Math.floor(z) + 1
    }
    return { range: { a, z }, replaced }
  }

  /** Never cut through a replacement: if part of "5 boats" -> "6 ships" clashes, show all of it. */
  function coverReplacements(range: Range): Range {
    let { a, z } = range
    for (let grew = true; grew; ) {
      grew = false
      for (const version of versions) {
        if (!version.hasDeletions || version.a > z || a > version.z) continue
        const wider = { a: Math.min(a, Math.ceil(version.a)), z: Math.max(z, Math.floor(version.z)) }
        if (wider.a < a || wider.z > z) {
          ;({ a, z } = wider)
          grew = true
        }
      }
    }
    return { a, z }
  }

  const isLive = (i: number) => chars[i]!.live
  const areas: (Range & { pieces: Piece[] })[] = []
  for (const pieces of overlapping(versions.flatMap((v) => remaining(v, () => true)))) {
    if (!isClash(pieces, isLive)) continue
    const area = { ...coverReplacements(wholeRange(pieces)), pieces }
    const last = areas.at(-1)
    if (last && area.a <= last.z) {
      last.z = Math.max(last.z, area.z)
      last.pieces.push(...area.pieces)
    } else areas.push(area)
  }

  let from = 0
  let at = 0
  return areas.map((area) => {
    for (; at < area.a; at++) if (isLive(at)) from++
    const merged = textIn(area, isLive)
    const shown = editsToShow(area.pieces).map((edit) => ({
      author: edit.author,
      note: noteKey(edit),
      text: textIn(area, (i) => after(edit, i)),
    }))
    shown.sort((x, y) => compare(x.author, y.author) || compare(x.note, y.note))
    return { versions: shown, merged, visible: { from, len: merged.length } }
  })
}

/** Every character ever typed, in document order, and where to find each one by client and clock. */
function readCharacters(doc: Y.Doc): { chars: Char[]; positions: Map<number, number[]> } {
  const chars: Char[] = []
  const positions = new Map<number, number[]>()
  for (let item = textOf(doc)._start; item; item = item.right) {
    if (!(item.content instanceof Y.ContentString)) continue
    const { client, clock } = item.id
    const { str } = item.content
    const byClock = positions.get(client) ?? []
    positions.set(client, byClock)
    for (let k = 0; k < str.length; k++) {
      byClock[clock + k] = chars.length
      chars.push({ ch: str[k]!, client, clock: clock + k, live: !item.deleted, deletedBy: [] })
    }
  }
  return { chars, positions }
}

/** The notes, ordered so that each comes after every note its author had seen. */
function readEdits(doc: Y.Doc, canSettle: CanSettle): Edit[] {
  return [...notesOf(doc).values()]
    .map((note) => ({
      ...note,
      seenTotal: Object.values(note.seen).reduce((sum, n) => sum + n, 0),
      settles: canSettle(note),
      deleted: [],
    }))
    .sort((x, y) => x.seenTotal - y.seenTotal || x.client - y.client || x.n - y.n)
}

const hadReceived = (edit: Edit, other: Edit): boolean => (edit.seen[other.client] ?? 0) > other.n

/** What is left of a version after removing the parts taken over by the edits that count. */
function remaining(version: Version, counts: (edit: Edit) => boolean): Piece[] {
  let ranges: Range[] = [{ a: version.a, z: version.z }]
  for (const cut of version.replacedBy) {
    if (!counts(cut.edit)) continue
    ranges = ranges.flatMap((range) => {
      if (cut.z < range.a || cut.a > range.z) return [range]
      const sides = [
        { a: range.a, z: Math.ceil(cut.a) - 1 },
        { a: Math.floor(cut.z) + 1, z: range.z },
      ]
      return sides.filter((side) => side.a <= side.z)
    })
  }
  return ranges.map((range) => ({ ...range, edit: version.edit, version }))
}

/** Splits pieces into groups that overlap. */
function overlapping(pieces: Piece[]): Piece[][] {
  const groups: Piece[][] = []
  let end = -1
  for (const piece of [...pieces].sort((x, y) => x.a - y.a)) {
    const group = groups.at(-1)
    if (group && piece.a <= end) {
      group.push(piece)
      end = Math.max(end, piece.z)
    } else {
      groups.push([piece])
      end = Math.max(-1, piece.z)
    }
  }
  return groups
}

/** The edits in a group. One that another in the group partly replaced is already inside that newer version. */
function editsToShow(pieces: Piece[]): Edit[] {
  const edits = [...new Set(pieces.map((piece) => piece.edit))]
  return edits.filter(
    (edit) => !pieces.some((p) => p.edit === edit && p.version.replacedBy.some((cut) => edits.includes(cut.edit))),
  )
}

const compare = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0)
