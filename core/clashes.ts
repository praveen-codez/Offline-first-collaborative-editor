// Clash finder. Pure: the same document gives the same clashes on every device.
//
// A clash = edits in the same place where neither author had received the other's, at least one of them
// made offline or on another branch. An edit is judged by what its author could see then, not by what is known now.
//
// Once open, a clash stays open until a note that may settle it. Someone who edits it further, even online,
// only changes their own version.
//
// It works on characters, including deleted ones, in document order. A character's "clock" is its number
// within the client that typed it. No clock times are used anywhere.
import * as Y from 'yjs'
import { noteKey, notesInOrder, textOf, type DeletedRun, type Note } from './doc.ts'

export interface Clash {
  versions: { author: string; note: string; text: string }[] // text '' means deleted
  merged: string // what the document holds there now
  visible: { from: number; len: number } // range in the current text
  /**
   * Set when every version is the same text, such as two people both changing "5" to "6". Nobody has to
   * choose: deleting these characters leaves that text once.
   */
  duplicates: DeletedRun[] | null
  /**
   * Set when nothing is left in the text here, such as "boats" deleted by one person and shortened by another.
   * These are the deleted characters. A pick of "deleted" has nothing to change, so it names them instead.
   */
  emptied: DeletedRun[] | null
  /** What stood here before anybody's version, for showing beside them. Null if that is no longer clear. */
  before?: string | null
}

const covered = new WeakMap<Clash, DeletedRun[]>()
/** Every character a clash is about, deleted ones too. Kept beside it, as these numbers say nothing about the clash itself. */
export const charactersOf = (clash: Clash): DeletedRun[] => covered.get(clash) ?? []

/** The different texts on offer, each with everyone who wrote it. */
export function choices(clash: Clash): { authors: string[]; text: string }[] {
  const byText = new Map<string, Set<string>>()
  for (const { author, text } of clash.versions) byText.set(text, (byText.get(text) ?? new Set()).add(author))
  return [...byText].map(([text, authors]) => ({ authors: [...authors], text }))
}

/** Says whether a note may close an open clash. Today: a valid owner pick. See policy.ts. */
export type CanSettle = (note: Note) => boolean

interface Edit extends Note {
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

/** The text one person stands for in a clash, as the characters it holds. */
interface OwnVersion {
  edit: Edit
  has: (i: number) => boolean
}

/** What is left of a version after later edits took over parts of it. */
interface Piece extends Range {
  edit: Edit
  version: Version
}

const WORD = /[\p{L}\p{N}\p{M}_'’]/u

/**
 * `upTo`: look at the document as it was when only these notes existed, for replaying it. It has to hold every
 * note that any of its notes had seen, as the first part of `notesInOrder` does.
 */
export function findClashes(doc: Y.Doc, canSettle: CanSettle, upTo?: Note[]): Clash[] {
  const { chars, positions } = readCharacters(doc, upTo)
  const edits = readEdits(upTo ?? notesInOrder(doc), canSettle)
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
      if (!before(edit, i)) {
        // Already deleted: only a pick names such characters, to say which clash it settles.
        if (edit.settles) places.push({ a: i, z: i })
        continue
      }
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
    // Join places that overlap, or that have no character between them. Only what this author could see counts:
    // a deleted line stays one place, whatever others typed in it or had deleted there before.
    const unseen = (i: number) => !before(edit, i) && !after(edit, i)
    places.sort((x, y) => x.a - y.a)
    const joined: Range[] = []
    for (const place of places) {
      const last = joined.at(-1)
      let end = last ? Math.floor(last.z) + 1 : 0
      while (last && end < Math.ceil(place.a) && unseen(end)) end++
      if (last && Math.ceil(place.a) <= end) last.z = Math.max(last.z, place.z)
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
    // People on different branches cannot see each other's edits, however good their connection.
    const apart = rivals.some((edit) => edit.branch !== rivals[0]!.branch)
    if (rivals.length < 2 || !(apart || rivals.some(keepsOpen))) return false
    const range = wholeRange(pieces)
    const merged = textIn(range, shown)
    return rivals.some((edit) => textIn(range, (i) => after(edit, i)) !== merged)
  }

  /** Everyone here had written the same text, so there was nothing to choose, only an extra copy to remove. */
  function isAgreed(pieces: Piece[]): boolean {
    const range = wholeRange(pieces)
    return new Set(editsToShow(pieces).map((edit) => textIn(range, (i) => after(edit, i)))).size === 1
  }

  // Go through the edits, oldest first, and let each take over what its author had seen.
  const versions: Version[] = []
  for (const edit of edits) {
    for (const place of placesChanged(edit)) {
      const { range, replaced } = whatItReplaces(edit, place)
      const hasDeletions = edit.deleted.some((i) => i >= range.a && i <= range.z)
      // If this was an open clash when the author edited it, only a settling note replaces everyone's
      // version. Anyone else replaces only their own.
      const open = edit.settles ? [] : overlapping(replaced).filter((group) => isClash(group, (i) => before(edit, i)) && !isAgreed(group))
      // Someone who could not see the box yet was still typing their own version.
      const next = open.length && !hasDeletions && !edit.unaware ? typedBeside(edit, place, open) : null
      if (next) {
        // New text next to an open clash is an edit of its own. Without this it would join the clash.
        for (const { version } of replaced) {
          if (next.afterClash && version.a < next.a) version.z = Math.min(version.z, next.a - 1)
          if (!next.afterClash && version.z > next.z) version.a = Math.max(version.a, next.z + 1)
        }
        versions.push({ edit, a: next.a, z: next.z, replacedBy: [], hasDeletions, contested: false })
        continue
      }
      for (const piece of replaced) {
        if (!open.length || piece.edit.client === edit.client) piece.version.replacedBy.push({ edit, ...range })
      }
      versions.push({ edit, ...range, replacedBy: [], hasDeletions, contested: open.length > 0 })
    }
  }

  /** Where an edit typed, if all of it is on one side of the clashes the author could see there. */
  function typedBeside(edit: Edit, place: Range, open: Piece[][]): (Range & { afterClash: boolean }) | null {
    const within = ({ a, z }: Range, wanted: (i: number) => boolean) => {
      const found: number[] = []
      for (let i = Math.max(0, Math.ceil(a)); i <= Math.min(chars.length - 1, Math.floor(z)); i++) if (wanted(i)) found.push(i)
      return found
    }
    const own = within(place, (i) => typed(edit, i) && after(edit, i))
    const clashed = open.flatMap((pieces) => within(wholeRange(pieces), (i) => before(edit, i)))
    if (!own.length || !clashed.length) return null
    const range = { a: own[0]!, z: own.at(-1)! }
    if (range.a > Math.max(...clashed)) return { ...range, afterClash: true }
    if (range.z < Math.min(...clashed)) return { ...range, afterClash: false }
    return null
  }

  /** The versions this author could see at a place: received, and not already replaced by others received. */
  function whatItReplaces(edit: Edit, place: Range): { range: Range; replaced: Piece[] } {
    let { a, z } = place
    const hidden = (i: number) => !before(edit, i) && !typed(edit, i)
    // Removing duplicates deletes only part of a clash, but settles all of it.
    const settlesAll = edit.settles && edit.from === edit.to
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
      if (settlesAll) [a, z] = [lowest, highest]
      while (Math.ceil(a) - 1 >= lowest && hidden(Math.ceil(a) - 1)) a = Math.ceil(a) - 1
      while (Math.floor(z) + 1 <= highest && hidden(Math.floor(z) + 1)) z = Math.floor(z) + 1
    }
    return { range: { a, z }, replaced }
  }

  /**
   * Never cut through a replacement: if part of "5 boats" -> "6 ships" clashes, show all of it. One that every
   * rival had seen before is not part of the disagreement, or clearing a page once would widen every later clash.
   */
  function coverReplacements(range: Range, rivals: Edit[]): Range {
    let { a, z } = range
    for (let grew = true; grew; ) {
      grew = false
      for (const version of versions) {
        if (!version.hasDeletions || version.a > z || a > version.z) continue
        if (rivals.every((edit) => hadReceived(edit, version.edit))) continue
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
    const area = { ...coverReplacements(wholeRange(pieces), editsToShow(pieces)), pieces }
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
    const rivals = ownVersions(area, withEveryTypist(area, editsToShow(area.pieces)))
    const shown = rivals.map(({ edit, has }) => ({ author: edit.author, note: noteKey(edit), text: textIn(area, has) }))
    shown.sort((x, y) => compare(x.author, y.author) || compare(x.note, y.note))
    const clash: Clash = {
      versions: shown,
      merged,
      visible: { from, len: merged.length },
      duplicates: findDuplicates(area, rivals),
      emptied: merged ? null : runsIn(area, () => true),
      before: textBefore(area, rivals.map(({ edit }) => edit)),
    }
    covered.set(clash, runsIn(area, () => true))
    return clash
  })

  /** What all of them had on their screens. Once somebody has edited an open clash, their screen held others' versions too. */
  function textBefore(area: Range, rivals: Edit[]): string | null {
    if (versions.some((v) => v.contested && v.a <= area.z && area.a <= v.z && remaining(v, () => true).length)) return null
    return textIn(area, (i) => {
      const { client, clock, deletedBy } = chars[i]!
      return rivals.every(({ sv }) => (sv[client] ?? 0) > clock) && !deletedBy.some((by) => rivals.every((edit) => hadReceived(edit, by)))
    })
  }

  /**
   * A clash can grow over text that nobody disputes. If no version contains that text, a pick would delete it
   * without anyone seeing, so whoever typed it is listed too.
   */
  function withEveryTypist(area: Range, rivals: Edit[]): Edit[] {
    const all = [...rivals]
    for (let i = area.a; i <= area.z; i++) {
      if (!isLive(i) || all.some((edit) => after(edit, i))) continue
      const typist = edits.find((edit) => typed(edit, i))
      if (typist) all.push(typist)
    }
    return all
  }

  /**
   * One version for each person: their newest, as typing is sent at every pause. If they had received someone
   * else's version by then, their screen showed a mix of both. Their own version is what they had before
   * that, with their later typing and deleting added.
   */
  function ownVersions(area: Range, rivals: Edit[]): OwnVersion[] {
    const newest = rivals.filter((edit) => !rivals.some((other) => other.client === edit.client && other.n > edit.n))
    const found = newest.map((edit) => {
      return { edit, has: ownText(area, edit) ?? ((i: number) => after(edit, i)) }
    })
    // Every visible character must be in some version, or a pick would delete it without anyone seeing.
    for (let i = area.a; i <= area.z; i++) {
      if (!isLive(i) || found.some(({ has }) => has(i))) continue
      for (const version of found) if (after(version.edit, i)) version.has = (j) => after(version.edit, j)
    }
    return found
  }

  /** What a person's version holds without the others' text, or null if their screen never showed a mix. */
  function ownText(area: Range, edit: Edit): ((i: number) => boolean) | null {
    const mixed = (own: Edit) => versions.some((v) => v.edit === own && v.contested && v.a <= area.z && area.a <= v.z)
    if (!mixed(edit)) return null
    // Their versions here, newest first, that lead up to this one. Only what they knew then counts.
    const line = [edit]
    const earlier = versions
      .filter((v) => v.edit.client === edit.client && v.edit.n < edit.n && v.a <= area.z && area.a <= v.z)
      .sort((x, y) => y.edit.n - x.edit.n)
    for (const { edit: own, replacedBy } of earlier) {
      if (!mixed(line.at(-1)!)) break
      const known = replacedBy.filter((by) => by.edit === edit || hadReceived(edit, by.edit))
      if (known.some((by) => by.edit.client !== edit.client)) continue
      if (known.length && !known.some((by) => line.includes(by.edit))) continue
      if (!line.includes(own)) line.push(own)
    }
    const base = line.at(-1)!
    if (base === edit) return null

    const later = edits.filter((other) => other.client === edit.client && other.n > base.n && other.n <= edit.n)
    const rewrites = later.filter((step) => rewrote(area, step))
    // Text that others deleted is still theirs if they typed on, but not if they then wrote the place anew.
    const dropped = (i: number) =>
      chars[i]!.deletedBy.some((by) => by.client !== edit.client && rewrites.some((step) => hadReceived(step, by) && !typed(step, i)))
    const held = new Set<number>()
    for (let i = area.a; i <= area.z; i++) {
      let there = after(base, i)
      for (const step of later) there = (there || (line.includes(step) && typed(step, i))) && !chars[i]!.deletedBy.includes(step)
      if (there && !dropped(i)) held.add(i)
    }
    return (i) => held.has(i)
  }

  /** Whether an edit started a place afresh: it deleted someone else's text or all of its author's own, or found nothing there. */
  function rewrote(area: Range, step: Edit): boolean {
    let empty = true
    let deletedOwn = false
    let keptOwn = false
    for (let i = area.a; i <= area.z; i++) {
      if (!before(step, i)) continue
      empty = false
      const deleted = chars[i]!.deletedBy.includes(step)
      if (chars[i]!.client !== step.client) {
        if (deleted) return true
      } else if (deleted) deletedOwn = true
      else keptOwn = true
    }
    return empty || (deletedOwn && !keptOwn)
  }

  function findDuplicates(area: Range, rivals: OwnVersion[]): DeletedRun[] | null {
    const texts = new Set(rivals.map(({ has }) => textIn(area, has)))
    if (texts.size !== 1) return null
    // Keep the first copy that is still whole. Every device chooses the same one.
    const whole = ({ has }: OwnVersion) => {
      for (let i = area.a; i <= area.z; i++) if (has(i) && !isLive(i)) return false
      return true
    }
    const kept = [...rivals].sort((x, y) => x.edit.client - y.edit.client || x.edit.n - y.edit.n).find(whole)
    if (!kept) return null
    const runs = runsIn(area, (i) => isLive(i) && !kept.has(i))
    return runs.length ? runs : null
  }

  function runsIn({ a, z }: Range, wanted: (i: number) => boolean): DeletedRun[] {
    const runs: DeletedRun[] = []
    for (let i = a; i <= z; i++) {
      if (!wanted(i)) continue
      const { client, clock } = chars[i]!
      const last = runs.at(-1)
      if (last && last[0] === client && last[1] + last[2] === clock) last[2]++
      else runs.push([client, clock, 1])
    }
    return runs
  }
}

/** Every character ever typed, in document order, and where to find each one by client and clock. */
function readCharacters(doc: Y.Doc, upTo?: Note[]): { chars: Char[]; positions: Map<number, number[]> } {
  // Looked up once for every character of every frame of a replay, so the runs are spread out first.
  const spread = (runs: DeletedRun[]) => {
    const found = new Map<number, Set<number>>()
    for (const [client, from, length] of runs) {
      const clocks = found.get(client) ?? new Set<number>()
      found.set(client, clocks)
      for (let c = from; c < from + length; c++) clocks.add(c)
    }
    return found
  }
  const typed = spread((upTo ?? []).map(({ client, from, to }) => [client, from, to - from]))
  const deleted = spread((upTo ?? []).flatMap(({ dels }) => dels))
  const chars: Char[] = []
  const positions = new Map<number, number[]>()
  for (let item = textOf(doc)._start; item; item = item.right) {
    if (!(item.content instanceof Y.ContentString)) continue
    const { client, clock } = item.id
    const { str } = item.content
    const byClock = positions.get(client) ?? []
    positions.set(client, byClock)
    for (let k = 0; k < str.length; k++) {
      if (upTo && !typed.get(client)?.has(clock + k)) continue // not typed yet at that point
      byClock[clock + k] = chars.length
      chars.push({ ch: str[k]!, client, clock: clock + k, live: upTo ? !deleted.get(client)?.has(clock + k) : !item.deleted, deletedBy: [] })
    }
  }
  return { chars, positions }
}

function readEdits(notes: Note[], canSettle: CanSettle): Edit[] {
  return notes.map((note) => ({ ...note, settles: canSettle(note), deleted: [] }))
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

/** Names a clash by its exact versions, so that it is another one as soon as a version changes. */
export const idOf = (clash: Clash): string => clash.versions.map((v) => `${v.note} ${v.text}`).sort().join('\n')
