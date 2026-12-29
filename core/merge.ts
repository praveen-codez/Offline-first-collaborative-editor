// Merging one branch into another. Everything is tried out in a separate document first, so that the target only
// changes when every clash is settled, and then in one step.
import * as Y from 'yjs'
import { addsAnything } from './changes.ts'
import type { BranchId } from './branches.ts'
import { addCommit, changesBetween, commitsOf, hasUncommitted, newest, type Change } from './commits.ts'
import { createDoc } from './doc.ts'
import { Recorder } from './recorder.ts'

/** Origin of a finished merge. It is not local typing, so the recorder leaves it alone: it brings its own notes. */
export const MERGE = 'merge'
const FROM_ELSEWHERE = 'elsewhere'

export interface MergeOptions {
  /** Of the document that the branch is merged into. */
  into: Recorder
  docId: string
  from: { id: BranchId; name: string }
  /** The whole branch, as a Yjs update. */
  source: Uint8Array
}

export class MergePreview {
  readonly doc = createDoc()
  /** Settles clashes in the preview. */
  readonly recorder: Recorder
  private readonly target: Recorder
  private readonly from: MergeOptions['from']
  private readonly source: Recorder

  constructor({ into, docId, from, source }: MergeOptions) {
    this.target = into
    this.from = from
    const { author } = into
    this.source = new Recorder(createDoc(), { author, docId, branch: from.id })
    // Picks belong to neither branch. If someone types on either at this very moment, in the same words, then
    // the two could not see each other, and that has to show as a clash.
    this.recorder = new Recorder(this.doc, { author, docId, branch: `merge-${this.doc.clientID}`, isOnline: () => true })
    this.takeTarget()
    this.takeSource(source)
  }

  /** Brings in what is new on the target. */
  takeTarget(): void {
    this.target.closeNote()
    this.take(this.doc, this.target.doc)
  }

  /** Brings in what is new on the branch. False if nothing was. */
  takeSource(update: Uint8Array): boolean {
    if (!addsAnything(this.source.doc, Y.decodeUpdate(update))) return false
    Y.applyUpdate(this.source.doc, update, FROM_ELSEWHERE)
    this.take(this.doc, this.source.doc)
    return true
  }

  private take(to: Y.Doc, from: Y.Doc): void {
    this.recorder.closeNote()
    Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)), FROM_ELSEWHERE)
  }

  /** Whether the branch holds anything that the target lacks. */
  get hasNews(): boolean {
    return addsAnything(this.target.doc, Y.decodeUpdate(Y.encodeStateAsUpdate(this.source.doc)))
  }

  /** What merging would change in the target's text. */
  changes(): Change[] {
    return changesBetween(this.doc, Y.snapshot(this.target.doc), null)
  }

  /**
   * Merges. Check first that `policy.clashes()` finds nothing in the preview. Text on either side without a commit
   * gets one, so that the merge has two real parents, and the target can be put back as it was.
   * Returns the message of the target's last commit before the merge, or null if it was empty.
   */
  finish(): string | null {
    const { target, source, from } = this
    if (hasUncommitted(target.doc)) addCommit(target, `Before merging ${from.name}`)
    if (hasUncommitted(source.doc)) addCommit(source, `${from.name}, as it was merged`)
    const first = newest(commitsOf(target.doc))
    this.takeTarget()
    this.take(this.doc, source.doc)
    const parents = new Set([...first, ...newest(commitsOf(this.doc))].map(({ id }) => id))
    addCommit(this.recorder, `Merged ${from.name}`, 'merge', { branch: target.branch, parents: [...parents] })
    Y.applyUpdate(target.doc, Y.encodeStateAsUpdate(this.doc, Y.encodeStateVector(target.doc)), MERGE)
    return first[0]?.message ?? null
  }
}
