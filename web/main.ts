// Start-up. The order matters: a wrong order loses notes or creates false clashes.
import { createDoc } from '../core/doc.ts'
import { OwnerPolicy } from '../core/policy.ts'
import { Recorder } from '../core/recorder.ts'
import { listClashes, watchClashes } from './clashes.ts'
import { createEditor } from './editor.ts'
import { claimDocument, keepOnDevice, localStore } from './store.ts'
import { SyncClient, type SyncStatus } from './sync.ts'

const NAME = 'name'

const element = <T extends HTMLElement>(id: string): T => {
  const found = document.getElementById(id)
  if (!found) throw new Error(`Missing #${id}`)
  return found as T
}
const show = (id: string, visible = true): void => {
  element(id).hidden = !visible
}
function notice(text: string): void {
  element('notice-text').textContent = text
  show('notice')
}

/** The document ID is in the link after "#". A page without one starts a new document. */
function documentId(): string {
  const existing = location.hash.slice(1)
  if (/^[0-9a-f]{32}$/.test(existing)) return existing
  const created = crypto.randomUUID().replaceAll('-', '') // M4 derives it from the owner's key
  history.replaceState(null, '', `#${created}`)
  return created
}

async function start(author: string): Promise<void> {
  const docId = documentId()
  show('join', false)
  if (!(await claimDocument(docId))) return notice('Already open in another tab. Close that tab, then try again.')

  const doc = createDoc()
  const stored = await keepOnDevice(docId, doc)
  if (!stored) notice('This browser cannot save the document. Text typed offline is lost if you close this page.')

  const recorder = new Recorder(doc, { author, docId, storage: localStore })
  recorder.recover()

  show('app')
  element('author').textContent = author
  const view = createEditor(element('editor'), doc)
  watchClashes(doc, recorder, new OwnerPolicy(doc, docId), (clashes) => {
    show('clashes', clashes.length > 0)
    listClashes(element('clash-list'), clashes)
  })

  const statusText: Record<SyncStatus, string> = {
    offline: stored ? 'Offline, saved on this device' : 'Offline, not saved',
    saving: 'Saving...',
    saved: 'All changes saved',
  }
  const status = element('status')
  const showStatus = (now: SyncStatus) => {
    if (status.textContent !== statusText[now]) status.textContent = statusText[now]
  }
  showStatus('offline')
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  const sync = new SyncClient(doc, recorder, `${scheme}://${location.host}/ws/${docId}`, { onStatus: showStatus })
  addEventListener('offline', () => sync.networkLost())
  addEventListener('online', () => sync.networkBack())
  sync.connect()
  view.focus()
}

const run = (author: string) =>
  start(author).catch((error: unknown) => {
    console.error(error)
    notice('The document could not be opened.')
  })

element('join').addEventListener('submit', (event) => {
  event.preventDefault()
  const author = element<HTMLInputElement>('name').value.trim()
  if (!author) return
  localStore.setItem(NAME, author)
  void run(author)
})
element('try-again').addEventListener('click', () => location.reload())
element('change-name').addEventListener('click', () => {
  localStore.removeItem(NAME)
  location.reload()
})
// Opening another document's link in the same tab only changes the hash, so load it properly.
addEventListener('hashchange', () => location.reload())

// Keeps the app itself on the device. A new version takes over once every tab has closed, never mid-edit.
if (import.meta.env.PROD) void navigator.serviceWorker?.register('/sw.js').catch(console.error)

const known = localStore.getItem(NAME)
if (!window.isSecureContext) notice('This page needs https:// or localhost to work.')
else if (known) void run(known)
else show('join')
