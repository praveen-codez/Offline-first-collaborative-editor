// Commits: named points in a document's life, comparing two of them, and going back to one.
//
// A commit does not copy the text. It holds a Yjs snapshot, which says which characters existed and which of them
// were deleted. Nothing is ever removed from the document, so that is enough to bring any commit's text back.
import * as Y from 'yjs'
import type { BranchId } from './branches.ts'
import { notesOf, textOf } from './doc.ts'
import type { Attributes } from './format.ts'
import { NOTE, type Recorder } from './recorder.ts'

export type CommitKind = 'commit' | 'restore' | 'merge'
const KINDS: readonly unknown[] = ['commit', 'restore', 'merge']
export const LONGEST_MESSAGE = 200

/** What is stored. Commits are added and never changed. */
interface StoredCommit {
  message: string
  author: string // display name, not verified
  branch?: string // the branch it was made on; absent on main
  kind: CommitKind
  /** Two for a merge, the branch it was merged into first, and after people committed without seeing each other's. */
  parents: string[]
  snapshot: Uint8Array
}
export interface Commit extends Omit<StoredCommit, 'snapshot'> {
  id: string
  moment: Y.Snapshot
}

/** A point to look at the text from: a commit's, or null for now. */
export type Moment = Y.Snapshot | null
export const BEFORE_ALL: Moment = Y.emptySnapshot

const storedIn = (doc: Y.Doc): Y.Map<StoredCommit> => doc.getMap<StoredCommit>('commits')
export const hasCommits = (doc: Y.Doc): boolean => storedIn(doc).size > 0

/** Every commit, each after its parents, in the same order on every device. No clock times are used. */
export function commitsOf(doc: Y.Doc): Commit[] {
  const found = new Map<string, Commit>()
  storedIn(doc).forEach((stored, id) => {
    const commit = readCommit(id, stored)
    if (commit) found.set(id, commit)
  })
  for (const commit of found.values()) commit.parents = commit.parents.filter((id) => found.has(id))
  const depths = new Map<string, number>()
  const depthOf = (id: string): number => {
    const known = depths.get(id)
    if (known !== undefined) return known
    depths.set(id, 0) // so that a made-up circle of parents ends
    const depth = 1 + Math.max(0, ...found.get(id)!.parents.map(depthOf))
    depths.set(id, depth)
    return depth
  }
  return [...found.values()].sort((x, y) => depthOf(x.id) - depthOf(y.id) || (x.id < y.id ? -1 : 1))
}

/** Commits come from other people, so everything in them is checked. */
function readCommit(id: string, stored: Partial<StoredCommit> | null): Commit | null {
  const { message, author, branch, kind, parents, snapshot } = stored ?? {}
  if (typeof message !== 'string' || typeof author !== 'string' || !KINDS.includes(kind)) return null
  if (branch !== undefined && typeof branch !== 'string') return null
  if (!Array.isArray(parents) || !(snapshot instanceof Uint8Array)) return null
  try {
    const moment = Y.decodeSnapshot(snapshot)
    return { id, message: message.slice(0, LONGEST_MESSAGE), author, ...(branch && { branch }), kind: kind!, parents: parents.filter((parent) => typeof parent === 'string'), moment }
  } catch {
    return null
  }
}

/** The commits that no other commit follows. More than one only after people committed without seeing each other's. */
export function newest(commits: Commit[]): Commit[] {
  const followed = new Set(commits.flatMap(({ parents }) => parents))
  return commits.filter(({ id }) => !followed.has(id))
}

/** Whether the text or its look differs from the newest commit. */
export function hasUncommitted(doc: Y.Doc): boolean {
  const heads = newest(commitsOf(doc))
  if (heads.length > 1) return true
  return changesBetween(doc, heads[0]?.moment ?? BEFORE_ALL, null).some(({ kind }) => kind !== 'same')
}

/** `at` is only for a merge, which is made in a document of its own. */
export function addCommit(recorder: Recorder, message: string, kind: CommitKind = 'commit', at?: { branch: BranchId; parents: string[] }): string {
  recorder.closeNote() // the commit must come after the note for everything in it
  const { doc, author } = recorder
  const branch = at?.branch ?? recorder.branch
  const id = `${doc.clientID}:${Y.getState(doc.store, doc.clientID)}`
  const parents = at?.parents ?? newest(commitsOf(doc)).map((commit) => commit.id)
  const stored: StoredCommit = { message: message.slice(0, LONGEST_MESSAGE), author, ...(branch && { branch }), kind, parents, snapshot: Y.encodeSnapshot(Y.snapshot(doc)) }
  doc.transact(() => storedIn(doc).set(id, stored), NOTE) // it is not an edit, so the recorder must not note it
  return id
}

export interface Change {
  kind: 'same' | 'added' | 'removed' | 'formatted'
  text: string
  author: string // who typed it
}

/** The text of both moments in one, cut wherever something differs. */
export function changesBetween(doc: Y.Doc, from: Moment, to: Moment): Change[] {
  const authors = new Map([...notesOf(doc).values()].map(({ client, author }) => [client, author]))
  const changes: Change[] = []
  let last: Change | undefined
  for (const { was, is } of stepsBetween(doc, from, to)) {
    const kind = !was ? 'added' : !is ? 'removed' : sameLook(was.look, is.look) ? 'same' : 'formatted'
    const { ch, client } = (is ?? was)!
    const author = authors.get(client) ?? 'Someone'
    if (last?.kind === kind && (last.author === author || kind === 'same' || kind === 'formatted')) last.text += ch
    else changes.push((last = { kind, text: ch, author }))
  }
  return changes
}

/**
 * Makes the text what it was at a moment, as one ordinary edit: later text is deleted, and text deleted since is
 * typed again. Call it inside a transaction.
 */
export function restore(text: Y.Text, moment: Y.Snapshot): void {
  const delta: { retain?: number; delete?: number; insert?: string; attributes?: Attributes }[] = []
  for (const { was, is } of stepsBetween(text.doc!, null, moment)) {
    const last = delta.at(-1)
    if (!is) {
      if (last?.delete) last.delete++
      else delta.push({ delete: 1 })
    } else if (!was) {
      // Whole runs, as half an emoji cannot be inserted by itself.
      if (last?.insert !== undefined && sameLook(last.attributes!, is.look)) last.insert += is.ch
      else delta.push({ insert: is.ch, attributes: { ...is.look } })
    } else {
      const attributes = patchFor(was.look, is.look)
      if (last?.retain && sameLook(last.attributes!, attributes)) last.retain++
      else delta.push({ retain: 1, attributes })
    }
  }
  text.applyDelta(delta) // its `sanitize: false` would drop a line break at the very end
}

/* Walking through both moments at once */

interface Letter {
  ch: string
  client: number
  look: Attributes
}
/** One character: in both moments, or only the earlier or the later one. */
type Step = { was: Letter; is: Letter } | { was: Letter; is: null } | { was: null; is: Letter }

function stepsBetween(doc: Y.Doc, from: Moment, to: Moment): Step[] {
  const steps: Step[] = []
  let removed: Letter[] = []
  let added: Letter[] = []
  const finishPlace = () => {
    steps.push(...matchRetyped(removed, added))
    removed = []
    added = []
  }
  let lookThen: Attributes = {}
  let lookLater: Attributes = {}
  for (let item = textOf(doc)._start; item; item = item.right) {
    const { client, clock } = item.id
    if (item.content instanceof Y.ContentFormat) {
      if (isThere(item, clock, from)) lookThen = withFormat(lookThen, item.content)
      if (isThere(item, clock, to)) lookLater = withFormat(lookLater, item.content)
    }
    if (!(item.content instanceof Y.ContentString)) continue
    const { str } = item.content
    for (let k = 0; k < str.length; k++) {
      const before = isThere(item, clock + k, from)
      const after = isThere(item, clock + k, to)
      const was = { ch: str[k]!, client, look: lookThen }
      const is = { ch: str[k]!, client, look: lookLater }
      if (before && after) {
        finishPlace()
        steps.push({ was, is })
      } else if (before) removed.push(was)
      else if (after) added.push(is)
    }
  }
  finishPlace()
  return steps
}

export const isThere = (item: Y.Item, clock: number, moment: Moment): boolean =>
  moment ? (moment.sv.get(item.id.client) ?? 0) > clock && !Y.isDeleted(moment.ds, Y.createID(item.id.client, clock)) : !item.deleted

export function withFormat(look: Attributes, { key, value }: Y.ContentFormat): Attributes {
  const { [key]: _old, ...rest } = look
  return value === null ? rest : { ...rest, [key]: value }
}

/**
 * Text can be deleted and typed again, by a pick or by going back to a commit. The characters are then new ones, but
 * nothing changed for a reader, so whole words that are equal at either end of a place count as the same.
 */
function matchRetyped(removed: Letter[], added: Letter[]): Step[] {
  const most = Math.min(removed.length, added.length)
  let start = 0
  while (start < most && removed[start]!.ch === added[start]!.ch) start++
  while (start && !(canCut(removed, start) && canCut(added, start))) start--
  let end = 0
  while (end < most - start && removed.at(-1 - end)!.ch === added.at(-1 - end)!.ch) end++
  while (end && !(canCut(removed, removed.length - end) && canCut(added, added.length - end))) end--
  const both = (from: number, to: number, shift: number): Step[] =>
    removed.slice(from, to).map((was, i) => ({ was, is: added[from + shift + i]! }))
  return [
    ...both(0, start, 0),
    ...removed.slice(start, removed.length - end).map((was) => ({ was, is: null })),
    ...added.slice(start, added.length - end).map((is) => ({ was: null, is })),
    ...both(removed.length - end, removed.length, added.length - removed.length),
  ]
}

const WORD = /[\p{L}\p{N}\p{M}_'’]/u
/** Never inside a word or between the two halves of an emoji. */
function canCut(letters: Letter[], at: number): boolean {
  const before = letters[at - 1]?.ch
  const after = letters[at]?.ch
  if (before === undefined || after === undefined) return true
  return !(WORD.test(before) && WORD.test(after)) && !/[\udc00-\udfff]/.test(after)
}

export function sameLook(one: Attributes, other: Attributes): boolean {
  if (one === other) return true
  const keys = Object.keys(one)
  return keys.length === Object.keys(other).length && keys.every((key) => key in other && JSON.stringify(one[key]) === JSON.stringify(other[key]))
}

/** What to set, and with null what to take away, to turn one look into another. */
function patchFor(from: Attributes, to: Attributes): Attributes {
  if (sameLook(from, to)) return {}
  const patch: Attributes = {}
  for (const key of Object.keys(from)) if (!(key in to)) patch[key] = null
  for (const [key, value] of Object.entries(to)) if (JSON.stringify(from[key]) !== JSON.stringify(value)) patch[key] = value
  return patch
}
