// The documents this device opened last, for the opening page. Only this browser knows the list, and nothing is sent.
import { readPlace } from '../core/branches.ts'
import type { NoteStorage } from '../core/recorder.ts'

const LIST = 'recent-documents'
const LAST = 'last-document' // what older versions kept: only the last place
const MOST = 12

export interface RecentDocument {
  place: string // as after "#" in a link, so with the branch that was open
  title: string // '' while there are no words in it
  words?: string // what follows the title, for a small picture of the page
}
const entry = (place: string, title: string, words?: string): RecentDocument => ({ place, title, ...(words && { words }) })
const sameDocument = (x: string, y: string): boolean => readPlace(x)?.docId === readPlace(y)?.docId

export class RecentDocuments {
  private readonly storage: NoteStorage

  constructor(storage: NoteStorage) {
    this.storage = storage
  }

  /** The one opened last comes first. */
  get all(): RecentDocument[] {
    const kept = this.storage.getItem(LIST)
    if (kept === null) {
      const last = this.storage.getItem(LAST)
      return last && readPlace(last) ? [{ place: last, title: '' }] : []
    }
    try {
      const list = JSON.parse(kept) as RecentDocument[]
      return list.filter(({ place, title, words = '' }) => typeof title === 'string' && typeof words === 'string' && readPlace(place))
    } catch {
      return [] // damaged
    }
  }

  opened(place: string, title: string, words?: string): void {
    const { all } = this
    const known = all.find((one) => sameDocument(one.place, place))
    this.keep([entry(place, title || known?.title || '', words || known?.words), ...all.filter((one) => !sameDocument(one.place, place))])
  }
  /** Leaves the order alone, as another document may have been opened since. */
  retitle(place: string, title: string, words?: string): void {
    this.keep(this.all.map((one) => (one.place === place ? entry(place, title, words) : one)))
  }
  forget(place: string): void {
    this.keep(this.all.filter((one) => !sameDocument(one.place, place)))
  }
  clear(): void {
    this.keep([])
  }

  private keep(list: RecentDocument[]): void {
    try {
      this.storage.setItem(LIST, JSON.stringify(list.slice(0, MOST)))
      this.storage.removeItem(LAST)
    } catch {
      // This browser keeps nothing. The list is only a help.
    }
  }
}
