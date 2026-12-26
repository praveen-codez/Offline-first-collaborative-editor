// The demo's own record of every edit, taken as it is made and kept outside the documents. Comparing it with
// the documents afterwards proves that nothing was lost. It must not use what it is meant to check.
import * as Y from 'yjs'
import { notesOf, textOf, typedText } from '../core/doc.ts'
import { historyOf } from '../core/history.ts'

interface Edit {
  typed: string[]
  removed: string[]
}

export interface Result {
  copies: number // documents compared, including the server's
  edits: number
  typed: number // characters, including those deleted since
  sameText: boolean
  problems: string[]
}

export class Ledger {
  private readonly edits = new Map<string, Edit>()

  /** Records what is typed and removed on one device. */
  follow(doc: Y.Doc): void {
    let shown = textOf(doc).toString()
    let current: Edit = { typed: [], removed: [] }
    textOf(doc).observe((event) => {
      let at = 0
      for (const { retain = 0, insert, delete: length = 0 } of event.delta) {
        at += retain
        const added = typeof insert === 'string' ? insert : ''
        if (event.transaction.local) {
          if (added) current.typed.push(added)
          if (length) current.removed.push(shown.slice(at, at + length))
        }
        shown = shown.slice(0, at) + added + shown.slice(at + length)
        at += added.length
      }
    })
    // A note closes the batch of edits made since the last one.
    notesOf(doc).observe((event) => {
      if (!event.transaction.local) return
      for (const key of event.keysChanged) this.edits.set(key, current)
      current = { typed: [], removed: [] }
    })
  }

  /** Compares every copy with the record. */
  check(copies: Map<string, Y.Doc>): Result {
    const problems: string[] = []
    const texts = new Set([...copies.values()].map((doc) => textOf(doc).toString()))
    for (const [name, doc] of copies) {
      const notes = notesOf(doc)
      const history = new Map(historyOf(doc, () => false, false).map((entry) => [entry.key, entry]))
      if (notes.size !== this.edits.size) problems.push(`${name} has ${notes.size} edits, not ${this.edits.size}`)
      for (const [key, { typed, removed }] of this.edits) {
        const note = notes.get(key)
        if (!note) {
          problems.push(`${name} is missing an edit`)
          continue
        }
        if (!sameLetters(typed, typedText(doc, note))) problems.push(`${name} lost text typed by ${note.author}`)
        // A pick can name characters that were already gone, so it may list more than it removed itself.
        const found = history.get(key)!.removed.map(({ text }) => text).join('')
        if (!(note.sig && !removed.length) && !sameLetters(removed, found)) {
          problems.push(`${name} lost text removed by ${note.author}`)
        }
      }
    }
    const count = [...this.edits.values()].reduce((sum, { typed }) => sum + typed.join('').length, 0)
    return { copies: copies.size, edits: this.edits.size, typed: count, sameText: texts.size === 1, problems }
  }
}

/** One piece must match exactly. Several were typed in any order, but are read in document order. */
function sameLetters(pieces: string[], found: string): boolean {
  if (pieces.length < 2) return (pieces[0] ?? '') === found
  return [...pieces.join('')].sort().join('') === [...found].sort().join('')
}
