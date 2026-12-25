// Keeps the list of clashes up to date and shows it. M4 replaces the list with a box inside the text.
import type * as Y from 'yjs'
import type { Clash } from '../core/clashes.ts'
import type { OwnerPolicy } from '../core/policy.ts'
import type { Recorder } from '../core/recorder.ts'

const DELAY = 150

/** Looks again shortly after a note closes or a remote change arrives, and never in the middle of an edit. */
export function watchClashes(doc: Y.Doc, recorder: Recorder, policy: OwnerPolicy, onChange: (clashes: Clash[]) => void): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let latest = 0
  const look = async () => {
    if (recorder.open) return // closing the note changes the document, which starts this again
    const turn = ++latest
    const clashes = await policy.clashes()
    if (turn === latest && !recorder.open) onChange(clashes)
  }
  const soon = () => {
    clearTimeout(timer)
    timer = setTimeout(() => void look().catch(console.error), DELAY)
  }
  doc.on('update', soon)
  soon()
}

/** Names and text come from other people, so they are only ever set as plain text. */
export function listClashes(list: HTMLElement, clashes: Clash[]): void {
  list.replaceChildren(
    ...clashes.map((clash) => {
      const item = document.createElement('li')
      item.textContent = clash.versions.map((v) => `${v.author}: ${v.text || '(deleted)'}`).join(' | ')
      return item
    }),
  )
}
