// What this device keeps: the document, the unfinished note and the person's name.
import { IndexeddbPersistence } from 'y-indexeddb'
import type * as Y from 'yjs'
import type { NoteStorage } from '../core/recorder.ts'

/** `?device=2` gives a window its own storage and lock, so one browser can act as several devices. */
const device = new URLSearchParams(location.search).get('device')
const suffix = device ? `@${device}` : ''

/** The same as localStorage, but separate for each `?device=`. */
export const localStore: NoteStorage = {
  getItem: (key) => localStorage.getItem(key + suffix),
  setItem: (key, value) => localStorage.setItem(key + suffix, value),
  removeItem: (key) => localStorage.removeItem(key + suffix),
}

/**
 * Makes this the only tab with the document open, until it closes. Two tabs would share one store and
 * could send each other's text without its note. Waits briefly, as a reloading page may still hold the lock.
 */
export function claimDocument(docId: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    navigator.locks
      .request(`doc:${docId}${suffix}`, { signal: AbortSignal.timeout(1500) }, () => {
        resolve(true)
        return new Promise(() => {}) // keep the lock while the page lives
      })
      .catch((error: DOMException) => (error.name === 'TimeoutError' ? resolve(false) : reject(error)))
  })
}

/** Loads the saved document and keeps saving it. False if this browser refuses to store anything. */
export async function keepOnDevice(docId: string, doc: Y.Doc): Promise<boolean> {
  if (!(await canStore())) return false
  await new IndexeddbPersistence(`doc:${docId}${suffix}`, doc).whenSynced
  // Asks the browser not to clear the document when space runs low. It may say no, and editing still works.
  void navigator.storage.persist?.().catch(() => false)
  return true
}

/** y-indexeddb waits forever if the database cannot be opened, so try that first. */
function canStore(): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open('can-store')
      request.onsuccess = () => {
        request.result.close()
        resolve(true)
      }
      request.onerror = () => resolve(false)
    } catch {
      resolve(false)
    }
  })
}
