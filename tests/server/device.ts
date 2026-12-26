// A device without a browser: the app's own document, recorder and sync client.
import { createDoc, notesOf, textOf } from '../../core/doc.ts'
import { Recorder } from '../../core/recorder.ts'
import { SyncClient, type SyncOptions, type SyncStatus } from '../../web/sync.ts'

export function device(url: string, author: string, options: SyncOptions = {}) {
  const doc = createDoc()
  const recorder = new Recorder(doc, { author, docId: 'test' })
  let status: SyncStatus = 'offline'
  const sync = new SyncClient(doc, recorder, url, { ...options, onStatus: (now) => (status = now) })
  return { doc, sync, text: textOf(doc), get status() { return status } }
}
export const newDocId = (): string => crypto.randomUUID().replaceAll('-', '')

/** Prints a document's last edits as the server has them, to explain a failure. */
export async function printNotes(url: string, last = 10): Promise<void> {
  const reader = device(url, 'Reader')
  reader.sync.connect()
  await new Promise((r) => setTimeout(r, 2000))
  console.log('      server:', JSON.stringify(reader.text.toString()))
  for (const note of [...notesOf(reader.doc).values()].slice(-last)) {
    const seen = Object.entries(note.seen).map(([client, n]) => `${client.slice(-4)}:${n}`)
    const dels = note.dels.map(([client, clock, length]) => `${String(client).slice(-4)}:${clock}+${length}`)
    console.log('       ', note.author, String(note.client).slice(-4), `n${note.n}`, `typed ${note.from}-${note.to}`, 'deleted', dels.join(' ') || '-', note.online ? 'online' : 'offline', note.sig ? 'signed' : '', 'seen', seen.join(' '))
  }
  reader.sync.disconnect()
}
