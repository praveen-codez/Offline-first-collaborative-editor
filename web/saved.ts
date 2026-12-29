// Says where the text is: on this device, on the server, or only one of them. The bar at the bottom always shows it, and
// a click explains it. Everything here is asked from the browser or the connection, never assumed.
import { element, make, setText } from './dom.ts'
import type { SyncStatus } from './sync.ts'

type State = 'yes' | 'wait' | 'no'
type Fact = [state: State, what: string, more: string]

const SERVER: Record<SyncStatus, Fact> = {
  saved: ['yes', 'On the server', 'Everything you typed has arrived, and the others can get it.'],
  saving: ['wait', 'On its way to the server', 'Your last words are being sent.'],
  offline: ['wait', 'Not connected to the server', 'What you type now waits here, and is sent when the connection is back.'],
  held: ['no', 'No access on the server', 'The server does not open this document to you now.'],
}

/** `stored`: this browser keeps the document. */
export function savedPanel(stored: boolean): (status: SyncStatus) => void {
  const button = element('saved')
  const popup = element('saved-menu')
  let server = SERVER.offline
  const device: Fact = stored
    ? ['yes', 'On this device', 'Each letter is stored as you type it, so closing or reloading the page does not lose it.']
    : ['no', 'Not on this device', 'This browser does not let the page store anything.']

  popup.addEventListener('beforetoggle', (event) => {
    if ((event as ToggleEvent).newState !== 'open') return
    const { right, top } = button.getBoundingClientRect()
    popup.style.inset = `auto ${Math.max(8, document.documentElement.clientWidth - right)}px ${innerHeight - top + 8}px auto`
    void explain()
  })
  async function explain(): Promise<void> {
    const opens = !!(await navigator.serviceWorker?.getRegistration())?.active
    const kept = stored && !!(await navigator.storage?.persisted?.().catch(() => false))
    const facts: Fact[] = [
      device,
      server,
      opens ? ['yes', 'Opens without internet', 'The editor itself is stored here too.'] : ['wait', 'Does not open without internet yet', 'Reload this page once while you are online.'],
    ]
    if (stored) facts.push(kept ? ['yes', 'Kept when the disk is full', 'The browser promised not to clear it.'] : ['wait', 'May be cleared when the disk is full', 'The browser did not promise to keep it. What has reached the server stays there.'])
    element('saved-facts').replaceChildren(...facts.map(([state, what, more]) => {
      const row = make('li', state)
      row.append(make('strong', '', what), make('span', '', more))
      return row
    }))
  }

  setText('saved-device', device[1])
  element('saved-device').className = device[0]
  return (status) => {
    server = SERVER[status]
    setText('saved-server', server[1])
    element('saved-server').className = server[0]
    button.dataset.status = status // for the line between the two
    if (popup.matches(':popover-open')) void explain()
  }
}

/** On the opening page: whether the editor itself is on this device already. Nothing is said where a browser cannot do that. */
export function showReady(): void {
  void navigator.serviceWorker?.ready.then(() => {
    setText('ready', 'Stored on this device: this editor opens without internet.')
    element('ready').className = 'yes'
  })
  if (!navigator.serviceWorker) return
  setText('ready', 'Storing this editor on your device, so that it opens without internet...')
  element('ready').className = 'wait'
}
