// "While you were away": what others changed while this device was not connected, said once on coming back.
import type * as Y from 'yjs'
import type { Clash } from '../core/clashes.ts'
import { noteKey, notesOf } from '../core/doc.ts'
import { arrivedSince, traceOf } from '../core/trace.ts'
import { inkOf } from './dom.ts'
import { say } from './news.ts'

const SETTLE = 800 // ms for the clashes to be worked out after the text has arrived

/** Call `left` when the connection is lost, and `back` when the server's copy is here again. */
export function watchAway(me: string, doc: Y.Doc, clashes: () => Clash[]): { left: () => void; back: () => void } {
  let known: Set<string> | null = null
  const left = () => {
    // A device that never had the document was not away from it.
    if (!known && notesOf(doc).size) known = new Set([...notesOf(doc).values()].map(noteKey))
  }
  left() // what this device had when the page opened
  return {
    left,
    back() {
      const before = known
      known = null
      if (!before) return
      setTimeout(() => {
        const changed = arrivedSince(traceOf(doc), before, me)
        if (!changed.length) return
        const parts = changed.map(({ author, places }) => `${author} changed ${places === 1 ? '1 place' : `${places} places`}`)
        const open = clashes().filter((clash) => !clash.duplicates).length
        if (open) parts.push(open === 1 ? '1 clash is open' : `${open} clashes are open`)
        say(inkOf(changed[0]!.author), 'While you were away: ', `${parts.join(', ')}.`)
      }, SETTLE)
    },
  }
}
