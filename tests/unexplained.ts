import * as Y from 'yjs'
import { notesOf, textOf } from '../core/doc.ts'

/** Characters whose typing or deleting is not covered by any note. Must be empty wherever text has been sent. */
export function unexplained(doc: Y.Doc): string[] {
  const typed = new Set<string>()
  const deleted = new Set<string>()
  for (const note of notesOf(doc).values()) {
    for (let clock = note.from; clock < note.to; clock++) typed.add(`${note.client}:${clock}`)
    for (const [client, clock, length] of note.dels) {
      for (let i = 0; i < length; i++) deleted.add(`${client}:${clock + i}`)
    }
  }
  const found: string[] = []
  for (let item = textOf(doc)._start; item; item = item.right) {
    if (!(item.content instanceof Y.ContentString)) continue // formatting is not text
    for (let i = 0; i < item.length; i++) {
      const id = `${item.id.client}:${item.id.clock + i}`
      if (!typed.has(id)) found.push(`typed ${id}`)
      if (item.deleted && !deleted.has(id)) found.push(`deleted ${id}`)
    }
  }
  return found
}
