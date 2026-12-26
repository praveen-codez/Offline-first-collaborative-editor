// What someone's change would do to the document, for the owner to read before accepting it.
import * as Y from 'yjs'
import { createDoc, noteKey, notesOf, textOf } from './doc.ts'
import { historyOf, type HistoryEntry } from './history.ts'

export interface Proposal {
  edits: HistoryEntry[]
  /** It changes text without saying so in a note, which the app itself never does. */
  unexplained: boolean
}

export function readProposal(doc: Y.Doc, change: Uint8Array): Proposal {
  const trial = createDoc()
  Y.applyUpdate(trial, Y.encodeStateAsUpdate(doc))
  const known = new Set([...notesOf(trial).values()].map(noteKey))
  const before = textOf(trial).toString()
  Y.applyUpdate(trial, change)
  const edits = historyOf(trial, () => false, false).filter(({ key }) => !known.has(key))
  const changed = textOf(trial).toString() !== before
  return { edits, unexplained: changed && !edits.some(({ typed, removed }) => typed.length || removed.length) }
}
