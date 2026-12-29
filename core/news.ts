// What happened to somebody's own words: the owner or a co-owner undid their change, or chose between versions.
import * as Y from 'yjs'
import { notesOf, textOf, typedText, type Note } from './doc.ts'

export interface News {
  by: string
  kind: 'undid' | 'chose'
  gone: string // their words that went
  now: string // what stands there instead, or was put back
}

/** Null if a note does not concern this person. `isPick`: it is a valid pick. */
export function newsFor(me: string, doc: Y.Doc, note: Note, isPick: boolean): News | null {
  if (note.author === me) return null
  const now = typedText(doc, note)
  if (note.undid === me) return { by: note.author, kind: 'undid', gone: deletedText(doc, note, () => true), now }
  if (!isPick) return null
  const mine = new Set([...notesOf(doc).values()].filter(({ author }) => author === me).map(({ client }) => client))
  const gone = deletedText(doc, note, (client) => mine.has(client))
  return gone ? { by: note.author, kind: 'chose', gone, now } : null
}

/** The words a note deleted that certain clients had typed. */
function deletedText(doc: Y.Doc, { dels }: Note, wanted: (client: number) => boolean): string {
  let text = ''
  for (let item = textOf(doc)._start; item; item = item.right) {
    const { client, clock } = item.id
    if (!(item.content instanceof Y.ContentString) || !wanted(client)) continue
    for (let k = 0; k < item.content.str.length; k++) {
      if (dels.some(([c, from, length]) => c === client && from <= clock + k && clock + k < from + length)) text += item.content.str[k]
    }
  }
  return text
}
