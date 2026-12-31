// The code of a share link, from the address. It is taken out of the address bar at once, so that copying the address
// or reloading does not pass it on, and kept in this tab until it has let this person in. Signing in loads the page
// again, also by way of Google, and the code has to last through that.
import { readPlace } from '../core/branches.ts'
import { splitLink } from '../core/links.ts'

const slot = (docId: string): string => `link:${docId}`
/** Also for a browser that does not let the page store anything. */
const held = new Map<string, string>()

export function takeLinkCode(): void {
  const { place, code } = splitLink(location.hash)
  const linked = code ? readPlace(place) : null
  if (!linked) return
  held.set(linked.docId, code!)
  try {
    sessionStorage.setItem(slot(linked.docId), code!)
  } catch {
    // it is still held for this page
  }
  history.replaceState(history.state, '', `${location.pathname}${location.search}#${place}`)
}

export function linkCodeFor(docId: string): string | null {
  try {
    return held.get(docId) ?? sessionStorage.getItem(slot(docId))
  } catch {
    return held.get(docId) ?? null
  }
}

/** It has done its work. */
export function forgetLinkCode(docId: string): void {
  held.delete(docId)
  try {
    sessionStorage.removeItem(slot(docId))
  } catch {
    // nothing was stored
  }
}
