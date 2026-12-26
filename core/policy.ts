// Who may close a clash: the owner, and people the server has vouched for on the owner's behalf. This is the one
// place that decides it.
import type * as Y from 'yjs'
import { findClashes, type CanSettle, type Clash } from './clashes.ts'
import { noteKey, notesOf, typedText } from './doc.ts'
import { checkPick } from './owner.ts'

export class OwnerPolicy {
  private readonly doc: Y.Doc
  private readonly docId: string
  /** Checking a signature is slow and asynchronous, so each result is kept with exactly what was checked. */
  private readonly checked = new Map<string, { content: string; valid: boolean }>()

  constructor(doc: Y.Doc, docId: string) {
    this.doc = doc
    this.docId = docId
  }

  async clashes(): Promise<Clash[]> {
    return findClashes(this.doc, await this.validPicks())
  }

  /** Checks every pick, then says which notes are valid ones. */
  async validPicks(): Promise<CanSettle> {
    // More picks can arrive during a check, so go on until none is left. An unchecked one would look fake.
    for (let found = true; found; ) {
      found = false
      for (const note of [...notesOf(this.doc).values()]) {
        if (!note.sig) continue
        const typed = typedText(this.doc, note)
        const content = JSON.stringify([note, typed])
        if (this.checked.get(noteKey(note))?.content === content) continue
        found = true
        this.checked.set(noteKey(note), { content, valid: await checkPick(this.docId, note, typed) })
      }
    }
    return (note) => !!note.sig && this.checked.get(noteKey(note))?.valid === true
  }
}
