// Keeps the list of clashes up to date, and lets the owner's page tidy up versions that are the same.
import type * as Y from 'yjs'
import type { Clash } from '../core/clashes.ts'
import type { Owner } from '../core/owner.ts'
import type { OwnerPolicy } from '../core/policy.ts'
import type { Recorder } from '../core/recorder.ts'
import { REMOTE } from './sync.ts'

const DELAY = 150

export interface ClashWatchOptions {
  doc: Y.Doc
  recorder: Recorder
  policy: OwnerPolicy
  owner: Owner | null
  onChange: (clashes: Clash[]) => void
}

/** Looks again shortly after a note closes or a remote change arrives, and never in the middle of an edit. */
export function watchClashes({ doc, recorder, policy, owner, onChange }: ClashWatchOptions): {
  pick: (clash: Clash, text: string) => Promise<boolean>
} {
  let timer: ReturnType<typeof setTimeout> | undefined
  let latest = 0
  let aware = true // everything received so far has been looked at and shown
  recorder.isAware = () => aware
  const look = async () => {
    if (recorder.open) return // closing the note changes the document, which starts this again
    const turn = ++latest
    const clashes = await policy.clashes()
    if (turn !== latest || recorder.open) return
    onChange(clashes)
    aware = true
    const same = owner && clashes.find((clash) => clash.duplicates)
    if (same) await recorder.removeDuplicates(() => find(same), owner)
  }
  /** The same clash as it is now, or nothing if it has changed since it was shown. */
  const find = async (shown: Clash) => (await policy.clashes()).find((clash) => idOf(clash) === idOf(shown))
  const soon = () => {
    clearTimeout(timer)
    timer = setTimeout(() => void look().catch(console.error), DELAY)
  }
  doc.on('update', (_update: Uint8Array, origin: unknown) => {
    if (origin === REMOTE) aware = false
    soon()
  })
  soon()
  return {
    pick: async (clash, text) => {
      const done = !!owner && (await recorder.pick(() => find(clash), text, owner))
      soon()
      return done
    },
  }
}

const idOf = (clash: Clash): string => clash.versions.map((v) => `${v.note} ${v.text}`).sort().join('\n')
