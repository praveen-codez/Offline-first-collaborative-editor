// The shared document: its text, and one note per batch of edits saying who made it and what they had seen.
import * as Y from 'yjs'

/** A deleted run of characters: client, first clock, length. "Clock" is Yjs's character counter, not time. */
export type DeletedRun = [client: number, clock: number, length: number]

export interface Note {
  author: string // display name, not verified
  client: number // Yjs client ID
  n: number // 0, 1, 2... per client, no gaps
  seen: Record<string, number> // client -> how many of its notes had been received
  from: number // first character number typed by this client
  to: number // one past the last
  sv: Record<string, number> // Yjs state vector when the note opened
  dels: DeletedRun[]
  online: boolean // connected when the note opened
  branch?: string // the branch it was made on; absent on main. For picks made while merging, a name used only once
  unaware?: true // others' changes had just arrived, and the author's page had not yet shown any clash they caused
  undid?: string // whose change the owner or a co-owner took back with it. Only for telling that person
  pub?: string // picks only: public key of the owner, or of a device with a grant, base64 SPKI
  sig?: string // picks only: base64 signature
  grant?: Grant // picks made without the owner key: why this device may pick
}

/** The owner key vouches for the room, and the room vouches for a device. Any device can check both offline. */
export interface Grant {
  owner: string // public key that the document ID is a hash of
  room: string // public key of the document's room on the server
  roomSig: string // the owner key's signature for the room
  user: string // whose device it is
  sig: string // the room's signature for the device
}

/** gc must stay off everywhere, including the server: deleted text is needed for versions and history. */
export const createDoc = (): Y.Doc => new Y.Doc({ gc: false })
export const textOf = (doc: Y.Doc): Y.Text => doc.getText('text')
export const notesOf = (doc: Y.Doc): Y.Map<Note> => doc.getMap<Note>('notes')
/** Facts about the document itself. Today only `owner`, written by the owner's page. */
export interface OwnerRecord {
  pub: string // base64 SPKI; it must hash to the document ID, so nobody can claim someone else's document
  name: string // display name, not verified
}
export const metaOf = (doc: Y.Doc): Y.Map<OwnerRecord> => doc.getMap<OwnerRecord>('meta')
export const noteKey = (note: Pick<Note, 'client' | 'n'>): string => `${note.client}:${note.n}`

/** All notes, each after every note its author had seen. The same order on every device. */
export function notesInOrder(doc: Y.Doc): Note[] {
  const seenBy = (note: Note) => Object.values(note.seen).reduce((sum, n) => sum + n, 0)
  return [...notesOf(doc).values()]
    .map((note) => ({ note, total: seenBy(note) }))
    .sort((x, y) => x.total - y.total || x.note.client - y.note.client || x.note.n - y.note.n)
    .map(({ note }) => note)
}

/** The characters a note typed, including any deleted since. */
export function typedText(doc: Y.Doc, note: Pick<Note, 'client' | 'from' | 'to'>): string {
  let typed = ''
  for (let item = textOf(doc)._start; item; item = item.right) {
    if (item.id.client !== note.client || !(item.content instanceof Y.ContentString)) continue
    const start = Math.max(0, note.from - item.id.clock)
    const end = Math.max(0, note.to - item.id.clock)
    typed += item.content.str.slice(start, end)
  }
  return typed
}
