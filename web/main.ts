// Start-up. The order matters: a wrong order loses notes or creates false clashes.
import type * as Y from 'yjs'
import type { Clash } from '../core/clashes.ts'
import { createDoc, metaOf } from '../core/doc.ts'
import { announceOwner, ownerName } from '../core/owner.ts'
import { OwnerPolicy } from '../core/policy.ts'
import { NOTE, Recorder } from '../core/recorder.ts'
import { setClashes } from './clash-box.ts'
import { watchClashes } from './clashes.ts'
import { element, inkOf, make, setText, show } from './dom.ts'
import { createEditor } from './editor.ts'
import { PresenceClient } from './presence.ts'
import { showHistory } from './history.ts'
import { backUp, createDocument, restore } from './owner.ts'
import { claimDocument, keepOnDevice, localStore, ownerKeys, type KeptOwner } from './store.ts'
import { SyncClient, type SyncStatus } from './sync.ts'
import { keepAppUpToDate } from './update.ts'

const NAME = 'name'
const LAST = 'last-document'

function notice(text: string): void {
  setText('notice-text', text)
  show('notice')
}

/** The document ID is in the link after "#". */
function linkedDocument(): string | null {
  const id = location.hash.slice(1)
  return /^[0-9a-f]{32}$/.test(id) ? id : null
}

async function start(author: string): Promise<void> {
  show('join', false)
  let docId = linkedDocument()
  if (!docId) {
    docId = await createDocument()
    history.replaceState(null, '', `#${docId}`)
  }
  if (!(await claimDocument(docId))) return notice('Already open in another tab. Close that tab, then try again.')

  const doc = createDoc()
  const stored = await keepOnDevice(docId, doc)
  if (!stored) notice('This browser cannot save the document. Text typed offline is lost if you close this page.')
  localStore.setItem(LAST, docId)

  const recorder = new Recorder(doc, { author, docId, storage: localStore })
  recorder.recover()
  const owner = (await ownerKeys.get(docId).catch(() => undefined)) ?? null

  show('app')
  setText('author', author)
  element('author').className = inkOf(author)
  const presence = new PresenceClient(doc, author)
  presence.watch(() => showPeople(presence))
  const onPick = owner && ((clash: Clash, text: string) => void clashes.pick(clash, text).catch(console.error))
  const view = createEditor(element('editor'), doc, { onPick, presence, toolbar: true })
  const policy = new OwnerPolicy(doc, docId)
  const clashes = watchClashes({
    doc,
    recorder,
    policy,
    owner,
    onChange: (found) => {
      view.dispatch({ effects: setClashes.of(found) })
      setText('clash-count', countText(found, !!owner))
    },
  })
  showHistory(element<HTMLDetailsElement>('history'), element('history-list'), doc, policy)
  let loaded = false // true once the server's copy has arrived
  if (owner) {
    announceOwner(doc, owner, author, NOTE)
    showOwner(owner)
  } else {
    offerKeyFile(docId)
    const describe = () => void describeOwner(doc, docId, loaded)
    metaOf(doc).observe(describe)
    describe()
  }

  const statusText: Record<SyncStatus, string> = {
    offline: stored ? 'Offline, saved on this device' : 'Offline, not saved',
    saving: 'Saving...',
    saved: 'All changes saved',
  }
  const showStatus = (status: SyncStatus) => {
    setText('status', statusText[status])
    element('bar').dataset.status = status
  }
  showStatus('offline')
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  const sync = new SyncClient(doc, recorder, `${scheme}://${location.host}/ws/${docId}`, {
    presence,
    onStatus: (status) => {
      showStatus(status)
      if (status !== 'saved' || loaded) return
      loaded = true
      if (!owner) void describeOwner(doc, docId, loaded)
    },
  })
  addEventListener('offline', () => sync.networkLost())
  addEventListener('online', () => sync.networkBack())
  sync.connect()
  view.focus()
}

/** Who else has the document open now. */
function showPeople(presence: PresenceClient): void {
  const names = [...new Set([...presence.others.values()].map(({ name }) => name))].sort()
  const shown = [...element('people').children].map((person) => person.textContent)
  if (names.join('\n') === shown.join('\n')) return // screen readers would announce it again
  element('people').replaceChildren(...names.map((name) => make('li', inkOf(name), name)))
}

function countText(clashes: Clash[], isOwner: boolean): string {
  const count = clashes.filter((clash) => !clash.duplicates).length
  if (!count) return ''
  const places = count === 1 ? '1 place' : `${count} places`
  return `${places} where people wrote different things. ${isOwner ? 'Choose a version.' : 'The owner will choose.'}`
}

function showOwner(owner: KeptOwner): void {
  show('owner')
  show('spare', !owner.backedUp)
  element('back-up').addEventListener('click', () => {
    backUp(owner).then(
      () => show('spare', false),
      () => setText('owner-text', 'The key file could not be saved. Please try again.'),
    )
  })
}

/** Tells everyone else who can settle clashes, or that nobody can. */
async function describeOwner(doc: Y.Doc, docId: string, loaded: boolean): Promise<void> {
  const name = await ownerName(doc, docId)
  if (name !== null) setText('guest-text', `Owner: ${name}. Only the owner can settle clashes.`)
  else if (loaded) {
    setText('guest-text', 'No owner found yet. If you made this document, open it on the device you made it on. If that device shows this message too, the document has no owner and its clashes cannot be settled. Choose "New document" to start one that you own.')
  }
}

function offerKeyFile(docId: string): void {
  show('guest')
  const input = element<HTMLInputElement>('key-file')
  input.addEventListener('change', async () => {
    const file = input.files?.[0]
    if (!file) return
    if (await restore(file, docId).catch(() => false)) location.reload()
    else setText('claim-result', 'That is not the owner key of this document.')
    input.value = ''
  })
}

const run = (author: string) =>
  start(author).catch((error: unknown) => {
    console.error(error)
    notice('The document could not be opened.')
  })

function askName(): void {
  element<HTMLInputElement>('name').value = localStore.getItem(NAME) ?? ''
  if (!linkedDocument()) {
    setText('open', 'New document')
    const last = localStore.getItem(LAST)
    element<HTMLAnchorElement>('last-link').href = `#${last}`
    show('last', !!last)
  }
  show('join')
}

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
element('copy-link').addEventListener('click', () => {
  const link = new URL(location.href)
  link.searchParams.delete('device') // it only means something in this browser
  navigator.clipboard.writeText(link.href).then(
    () => {
      setText('copy-link', 'Link copied')
      setTimeout(() => setText('copy-link', 'Copy link'), 2000)
    },
    () => prompt('Copy this link:', link.href), // the browser refused
  )
})
element('new-document').addEventListener('click', () => {
  history.pushState(null, '', location.pathname + location.search) // the back button returns to this document
  location.reload()
})
element('reload').addEventListener('click', () => location.reload())
// Opening another document's link in the same tab only changes the hash, so load it properly.
addEventListener('hashchange', () => location.reload())

if (import.meta.env.PROD) keepAppUpToDate(() => show('update'))

const known = localStore.getItem(NAME)
if (!window.isSecureContext) notice('This page needs https:// or localhost to work.')
else if (known && linkedDocument()) void run(known)
else askName()
