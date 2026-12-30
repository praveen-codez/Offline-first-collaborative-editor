// The large word in the middle of the bar while there is no connection. It repeats #status, which screen readers get.
import type { SyncStatus } from './sync.ts'
import { element, setText, show } from './dom.ts'

const FIRST = 900 // a page that has just opened is not offline yet, only not connected
const LATER = 150
const GOOD_NEWS = 2000

/** Tell it every status, with the words for it. */
export function offlineBadge(): (status: SyncStatus, words: string) => void {
  const badge = element('offline-badge')
  let timer: ReturnType<typeof setTimeout> | undefined
  let wait = FIRST
  let last: SyncStatus | undefined
  return (status, words) => {
    if (status === last && status !== 'offline') return
    clearTimeout(timer)
    last = status
    if (status === 'offline') {
      const open = () => {
        badge.className = ''
        setText('offline-badge', words)
        show('offline-badge')
      }
      if (badge.hidden) timer = setTimeout(open, wait)
      else open()
      return
    }
    wait = LATER
    if (badge.hidden) return
    if (status === 'held') return show('offline-badge', false)
    badge.className = 'is-back'
    setText('offline-badge', status === 'saving' ? 'Back online, saving...' : words)
    if (status === 'saved') timer = setTimeout(() => show('offline-badge', false), GOOD_NEWS)
  }
}
