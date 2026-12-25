// A device without a browser: the app's own document, recorder and sync client.
import { createDoc, textOf } from '../../core/doc.ts'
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
