// Who is here, where their cursor is, and what they are typing but have not sent yet. None of it is ever stored.
//
// Letters that have not been sent have no meaning on another device, so every place is described from the
// nearest letter that everyone has: "3 unsent letters after that one".
import * as Y from 'yjs'
import { textOf, type DeletedRun } from './doc.ts'
import { placesOf } from './recorder.ts'

export type CharId = [client: number, clock: number]

/** A place in the text: after a sent letter (null: the start), then this many of the person's unsent letters. */
export interface Spot {
  after: CharId | null
  plus: number
}
/** Letters typed but not sent yet. */
export interface Added {
  after: CharId | null
  clock: number // number of the first letter
  text: string
}
export interface Presence {
  name: string
  client: number // Yjs client ID
  head: Spot | null // the cursor
  anchor: Spot | null // where the selection started; the same as head if nothing is selected
  added: Added[]
  removed: DeletedRun[] // sent letters this person has deleted, but not told anyone yet
}
/** A person's edits since their last message. */
export interface Unsent {
  from: number // their first unsent letter
  removed: DeletedRun[]
}
export interface Selection {
  anchor: number
  head: number
}

const LONGEST_PREVIEW = 2000 // letters; more, such as a big paste, appears when it is sent
const MOST_PARTS = 200

export function describePresence(doc: Y.Doc, name: string, unsent: Unsent, selection: Selection | null): Presence {
  const client = doc.clientID
  const spots = new Map<number, Spot>([[0, { after: null, plus: 0 }]])
  const wanted = selection ? [selection.anchor, selection.head] : []
  const added: Added[] = []
  let after: CharId | null = null
  let plus = 0
  let at = 0
  let room = LONGEST_PREVIEW
  for (let item = textOf(doc)._start; item; item = item.right) {
    if (!(item.content instanceof Y.ContentString)) continue
    const { client: typist, clock } = item.id
    const sent = typist === client ? Math.max(0, Math.min(item.length, unsent.from - clock)) : item.length
    if (sent) {
      if (!item.deleted) {
        for (const i of wanted) if (i > at && i <= at + sent) spots.set(i, { after: [typist, clock + i - at - 1], plus: 0 })
        at += sent
      }
      after = [typist, clock + sent - 1]
      plus = 0
    }
    if (sent === item.length || item.deleted) continue
    const text = item.content.str.slice(sent)
    for (const i of wanted) if (i > at && i <= at + text.length) spots.set(i, { after, plus: plus + i - at })
    if (room > 0 && added.length < MOST_PARTS) added.push({ after, clock: clock + sent, text: text.slice(0, room) })
    room -= text.length
    at += text.length
    plus += text.length
  }
  return {
    name,
    client,
    head: (selection && spots.get(selection.head)) ?? null,
    anchor: (selection && spots.get(selection.anchor)) ?? null,
    added,
    removed: unsent.removed.filter(([typist, clock]) => typist !== client || clock < unsent.from).slice(-MOST_PARTS),
  }
}

/** Where to draw a person, as positions in this device's text. */
export interface Drawing {
  head: number | null
  selected: { from: number; to: number } | null
  added: { at: number; text: string; caret: number | null }[] // caret: the cursor is this far into these letters
  removed: { from: number; to: number }[]
}

export function drawPresence(doc: Y.Doc, { client, head, anchor, added, removed }: Presence): Drawing {
  const received = Y.getState(doc.store, client)
  // Letters that have arrived since are in the text already.
  const waiting = added
    .map(({ after, clock, text }) => ({ after, text: text.slice(Math.max(0, received - clock)) }))
    .filter(({ text }) => text)
  const groups: { at: number; after: CharId | null; text: string; arrived: number; caret: number | null }[] = []
  for (const { after, text } of waiting) {
    const at = positionAfter(doc, after)
    if (at === null) continue
    const last = groups.at(-1)
    if (last && same(last.after, after)) last.text += text
    else {
      const all = added.filter((part) => same(part.after, after)).reduce((sum, part) => sum + part.text.length, 0)
      const left = waiting.filter((part) => same(part.after, after)).reduce((sum, part) => sum + part.text.length, 0)
      groups.push({ at: at + all - left, after, text, arrived: all - left, caret: null })
    }
  }
  const locate = (spot: Spot | null, isHead: boolean): number | null => {
    if (!spot) return null
    const group = groups.find(({ after }) => same(after, spot.after))
    if (group && spot.plus > group.arrived) {
      if (isHead) group.caret = Math.min(group.text.length, spot.plus - group.arrived)
      return group.at
    }
    const known = positionAfter(doc, spot.after)
    if (known === null) return null
    const at = Math.min(textOf(doc).length, known + spot.plus)
    // Unsent letters at the same position come after the cursor, or it would be inside them.
    const next = groups.find((group) => group.at === at)
    if (isHead && next && !spot.plus) next.caret = 0
    return at
  }
  const to = locate(head, true)
  const from = locate(anchor, false)
  return {
    head: to,
    selected: from === null || to === null || from === to ? null : { from: Math.min(from, to), to: Math.max(from, to) },
    added: groups.map(({ at, text, caret }) => ({ at, text, caret })),
    removed: placesOf(doc, removed).map(([at, length]) => ({ from: at, to: at + length })),
  }
}

const same = (x: CharId | null, y: CharId | null): boolean => x?.[0] === y?.[0] && x?.[1] === y?.[1]

/** The position just after a letter, even a deleted one. Null if this device does not have it yet. */
function positionAfter(doc: Y.Doc, after: CharId | null): number | null {
  if (!after) return 0
  let at = 0
  for (let item = textOf(doc)._start; item; item = item.right) {
    const { client, clock } = item.id
    const visible = !item.deleted && item.countable
    if (client === after[0] && clock <= after[1] && after[1] < clock + item.length) {
      return visible ? at + after[1] - clock + 1 : at
    }
    if (visible) at += item.length
  }
  return null
}

export const packPresence = (presence: Presence): Uint8Array => new TextEncoder().encode(JSON.stringify(presence))

/** Reads what another person sent. Null if it is damaged, as nothing about it can be trusted. */
export function readPresence(data: Uint8Array): Presence | null {
  try {
    const { name, client, head, anchor, added, removed } = JSON.parse(new TextDecoder().decode(data)) as Presence
    const isId = (id: unknown) => id === null || (isNumbers(id) && id.length === 2)
    const isSpot = (spot: Spot | null) => spot === null || (isId(spot.after) && isCount(spot.plus))
    const ok =
      typeof name === 'string' &&
      isCount(client) &&
      isSpot(head) &&
      isSpot(anchor) &&
      added.length <= MOST_PARTS &&
      added.every((part) => isId(part.after) && isCount(part.clock) && typeof part.text === 'string') &&
      removed.length <= MOST_PARTS &&
      removed.every((run) => isNumbers(run) && run.length === 3)
    return ok ? { name: name.slice(0, 40), client, head, anchor, added, removed } : null
  } catch {
    return null
  }
}
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0
const isNumbers = (value: unknown): value is number[] => Array.isArray(value) && value.every(isCount)

const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
/** The start of the letter that `at` lies in. A cursor drawn inside an emoji, or before a vowel sign, breaks it in two. */
export const startOfLetter = (text: string, at: number): number => letters.segment(text).containing(at)?.index ?? at
