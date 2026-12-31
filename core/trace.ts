// Where every character came from, for replaying a document, saying who wrote some words, and saying what arrived.
import * as Y from 'yjs'
import { noteKey, notesInOrder, textOf, type DeletedRun, type Note } from './doc.ts'
import { PICTURE, type Run } from './format.ts'

export interface Traced {
  ch: string // '' for a formatting marker, which lies between the letters
  mark?: { key: string; value: unknown } // a marker: from here on, this attribute has this value
  live: boolean // still in the text
  typed: number // index in `notes` of the edit that typed it, or -1 if no note says so yet
  removed: number[] // indexes of the edits that deleted it, oldest first
}

export interface Trace {
  notes: Note[] // each after everything its author had seen
  chars: Traced[] // every character ever typed, in document order
}

export function traceOf(doc: Y.Doc): Trace {
  const notes = notesInOrder(doc)
  const chars: Traced[] = []
  const byClient = new Map<number, Traced[]>() // the index is the clock, with gaps
  for (let item = textOf(doc)._start; item; item = item.right) {
    const { content } = item
    if (!(content instanceof Y.ContentString) && !(content instanceof Y.ContentFormat)) continue
    const { client, clock } = item.id
    const own = byClient.get(client) ?? []
    byClient.set(client, own)
    for (let k = 0; k < item.length; k++) {
      const what = content instanceof Y.ContentString ? { ch: content.str[k]! } : { ch: '', mark: { key: content.key, value: content.value } }
      const char: Traced = { ...what, live: !item.deleted, typed: -1, removed: [] }
      own[clock + k] = char
      chars.push(char)
    }
  }
  const each = ([client, from, length]: DeletedRun, act: (char: Traced) => void) => {
    for (let clock = from; clock < from + length; clock++) {
      const char = byClient.get(client)?.[clock]
      if (char) act(char)
    }
  }
  notes.forEach((note, i) => {
    each([note.client, note.from, note.to - note.from], (char) => (char.typed = i))
    for (const run of note.dels) each(run, (char) => char.removed.push(i))
  })
  return { notes, chars }
}

export interface Piece {
  author: string
  text: string
}

/**
 * The text as it was after the first `step` edits, cut wherever the typist or the look changes. Each run's typist is
 * in the attribute `by`. What no note speaks of, such as tidying by the editor, only shows as it is at the end.
 */
export function runsAt({ notes, chars }: Trace, step: number): Run[] {
  const end = step >= notes.length
  const runs: Run[] = []
  const looks: Record<string, unknown> = {}
  let at = 0
  let last = ''
  for (const { ch, mark, typed, removed, live } of chars) {
    const gone = removed.length ? removed[0]! < step : !live && end
    if (typed < 0 ? !(end && live) : typed >= step || gone) continue
    if (mark) {
      if (mark.value === null) delete looks[mark.key]
      else looks[mark.key] = mark.value
      continue
    }
    const attributes = { ...looks, by: notes[typed]?.author ?? 'Someone' }
    const key = JSON.stringify(attributes)
    const run = runs.at(-1)
    // A picture stays apart, as it carries the picture itself.
    if (run && key === last && ch !== PICTURE && !run.text.endsWith(PICTURE)) {
      run.text += ch
      run.to = ++at
    } else runs.push({ from: at, to: ++at, text: ch, attributes })
    last = key
  }
  return runs
}

export interface Origin {
  written: Piece[] // the words asked about, by who typed them
  earlier: { author: string; by: string; text: string }[] // words that stood there before: typed by, removed by
  settled: string[] // who settled a clash there
}

/** Who wrote the words between two places of the current text, and what stood there before. */
export function originOf({ notes, chars }: Trace, from: number, to: number, isPick: (note: Note) => boolean): Origin {
  const letters = chars.filter((char) => !char.mark)
  let at = 0
  let first = -1
  let last = -1
  letters.forEach(({ live }, i) => {
    if (!live) return
    if (at === from) first = i
    if (at === to - 1) last = i
    at++
  })
  const origin: Origin = { written: [], earlier: [], settled: [] }
  if (first < 0 || last < 0) return origin
  // Deleted characters right beside the words are what they replaced.
  while (first > 0 && !letters[first - 1]!.live) first--
  while (last < letters.length - 1 && !letters[last + 1]!.live) last++
  const settled = new Set<string>()
  for (const { ch, live, typed, removed } of letters.slice(first, last + 1)) {
    const author = notes[typed]?.author ?? 'Someone'
    for (const i of [typed, ...removed]) if (notes[i] && isPick(notes[i])) settled.add(notes[i].author)
    if (live) {
      const piece = origin.written.at(-1)
      if (piece?.author === author) piece.text += ch
      else origin.written.push({ author, text: ch })
    } else {
      const by = notes[removed[0]!]?.author ?? 'Someone'
      const piece = origin.earlier.at(-1)
      if (piece?.author === author && piece.by === by) piece.text += ch
      else origin.earlier.push({ author, by, text: ch })
    }
  }
  origin.settled = [...settled]
  return origin
}

/** How many separate places each other person changed with edits that are not in `known`. */
export function arrivedSince({ notes, chars }: Trace, known: ReadonlySet<string>, me: string): { author: string; places: number }[] {
  const isNew = notes.map((note) => note.author !== me && !known.has(noteKey(note)))
  const places = new Map<string, number>()
  let before = new Set<string>() // who had changed the character before this one
  for (const { typed, removed } of chars) {
    const here = new Set([typed, ...removed].filter((i) => isNew[i]).map((i) => notes[i]!.author))
    for (const author of here) if (!before.has(author)) places.set(author, (places.get(author) ?? 0) + 1)
    before = here
  }
  return [...places].map(([author, count]) => ({ author, places: count }))
}

export interface Contribution {
  author: string
  written: number // words they typed, including any removed since
  kept: number // words of theirs still in the text
  removed: number // words they removed, whoever had typed them
}

const IN_WORD = /[\p{L}\p{N}\p{M}_'’]/u

/** Words for each person. A word two people typed parts of counts for each part. */
export function contributionsOf({ notes, chars }: Trace): Contribution[] {
  const all = new Map<string, Contribution>()
  /** Counts the words of each run of letters that `who` answers with the same person. */
  const count = (what: 'written' | 'kept' | 'removed', who: (char: Traced) => string | undefined) => {
    let before: string | undefined
    for (const char of chars) {
      if (char.mark || (what === 'kept' && !char.live)) continue
      const author = IN_WORD.test(char.ch) ? who(char) : undefined
      if (author !== undefined && author !== before) {
        const one = all.get(author) ?? { author, written: 0, kept: 0, removed: 0 }
        all.set(author, one)
        one[what]++
      }
      before = author
    }
  }
  count('written', ({ typed }) => notes[typed]?.author)
  count('kept', ({ typed, live }) => (live ? notes[typed]?.author : undefined))
  count('removed', ({ removed }) => notes[removed[0]!]?.author)
  return [...all.values()].sort((x, y) => y.kept - x.kept || y.written - x.written || (x.author < y.author ? -1 : 1))
}
