// Which version people who cannot settle a clash, or have not yet, would choose. It only informs whoever decides.
// Kept in the document, so it works offline. One entry for each person and clash, so no two people write the same one.
import type * as Y from 'yjs'
import { idOf, type Clash } from './clashes.ts'
import { NOTE } from './recorder.ts'

interface Opinion {
  author: string // display name, not verified
  text: string // the version they prefer
}

const storedIn = (doc: Y.Doc): Y.Map<Opinion> => doc.getMap<Opinion>('opinions')
const keyOf = (author: string, clash: Clash): string => JSON.stringify([author, idOf(clash)])

/** Who prefers this version of this clash, by name, in the same order everywhere. */
export function supportersOf(doc: Y.Doc, clash: Clash, text: string): string[] {
  const id = idOf(clash)
  const names: string[] = []
  storedIn(doc).forEach((opinion, key) => {
    // Opinions come from other people, so they are checked.
    if (typeof opinion?.author === 'string' && opinion.text === text && key === JSON.stringify([opinion.author, id])) names.push(opinion.author)
  })
  return names.sort()
}

/** Says that this is the version they would choose. Said again, it is taken back. */
export function prefer(doc: Y.Doc, author: string, clash: Clash, text: string): void {
  const opinions = storedIn(doc)
  const key = keyOf(author, clash)
  doc.transact(() => {
    if (opinions.get(key)?.text === text) opinions.delete(key)
    else opinions.set(key, { author, text })
  }, NOTE) // not an edit of the text
}
