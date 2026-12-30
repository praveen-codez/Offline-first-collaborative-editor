// Looking inside a Yjs change before deciding what to do with it.
import * as Y from 'yjs'
import type { Note } from './doc.ts'

type Change = ReturnType<typeof Y.decodeUpdate>

/**
 * Whether a change holds anything this document lacks. A reconnecting page always sends its list of deletions,
 * and drops format markers that do nothing, so most changes sent then add nothing.
 */
export function addsAnything(doc: Y.Doc, { structs, ds }: Change): boolean {
  for (const struct of structs) {
    if (!(struct instanceof Y.Skip) && struct.id.clock + struct.length > Y.getState(doc.store, struct.id.client)) return true
  }
  for (const [client, runs] of ds.clients) {
    const known = doc.store.clients.get(client)
    for (const { clock, len } of runs) {
      if (!known || clock + len > Y.getState(doc.store, client)) return true
      for (let i = Y.findIndexSS(known, clock); i < known.length && known[i]!.id.clock < clock + len; i++) {
        const item = known[i]!
        if (!item.deleted && item instanceof Y.Item && !(item.content instanceof Y.ContentFormat)) return true
      }
    }
  }
  return false
}

/**
 * Whether a change holds a pick, which only some may make: one made with the server's permission, and, once the
 * document was given to somebody else, also one made with the owner key itself.
 */
export function holdsPick({ structs }: Change, alsoOwnerKey: boolean): boolean {
  const isPick = (note: Partial<Note> | null) => !!note?.grant || (alsoOwnerKey && !!note?.sig)
  return structs.some((struct) => struct instanceof Y.Item && struct.content instanceof Y.ContentAny && struct.content.arr.some(isPick))
}
