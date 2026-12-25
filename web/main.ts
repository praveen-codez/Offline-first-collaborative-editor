// Start-up. Local storage, note recovery and the one-tab lock join this order in M2.
import { createDoc } from '../core/doc.ts'
import { Recorder } from '../core/recorder.ts'
import { createEditor } from './editor.ts'
import { SyncClient, type SyncStatus } from './sync.ts'

const STATUS_TEXT: Record<SyncStatus, string> = {
  offline: 'Offline', // M2 adds "saved on this device", once that is true
  saving: 'Saving...',
  saved: 'All changes saved',
}

const element = <T extends HTMLElement>(id: string): T => {
  const found = document.getElementById(id)
  if (!found) throw new Error(`Missing #${id}`)
  return found as T
}

/** The document ID is in the link after "#". A page without one starts a new document. */
function documentId(): string {
  const existing = location.hash.slice(1)
  if (/^[0-9a-f]{32}$/.test(existing)) return existing
  const created = crypto.randomUUID().replaceAll('-', '') // M4 derives it from the owner's key
  history.replaceState(null, '', `#${created}`)
  return created
}

function start(author: string): void {
  const docId = documentId()
  const doc = createDoc()
  const recorder = new Recorder(doc, { author, docId })
  const view = createEditor(element('editor'), doc)
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  const status = element('status')
  const sync = new SyncClient(doc, recorder, `${scheme}://${location.host}/ws/${docId}`, {
    onStatus: (now) => {
      if (status.textContent !== STATUS_TEXT[now]) status.textContent = STATUS_TEXT[now]
    },
  })
  sync.connect()
  view.focus()
}

element<HTMLFormElement>('join').addEventListener('submit', (event) => {
  event.preventDefault()
  const author = element<HTMLInputElement>('name').value.trim()
  if (!author) return
  element('join').hidden = true
  element('app').hidden = false
  start(author)
})
// Opening another document's link in the same tab only changes the hash, so load it properly.
addEventListener('hashchange', () => location.reload())
