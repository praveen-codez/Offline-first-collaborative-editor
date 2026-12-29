// The demo's second part, without a page so that tests can run it: Ravi works on a branch while Asha changes main,
// and then Asha merges. The documents, recorders, commits and merge preview are the app's own.
import * as Y from 'yjs'
import { MAIN, MAIN_NAME, type BranchId } from '../core/branches.ts'
import { addCommit, commitsOf, type Commit } from '../core/commits.ts'
import { createDoc, textOf } from '../core/doc.ts'
import { MergePreview } from '../core/merge.ts'
import { announceOwner, createOwnerKey, type Owner } from '../core/owner.ts'
import { OwnerPolicy } from '../core/policy.ts'
import { NOTE, Recorder } from '../core/recorder.ts'
import { Ledger, type Result } from './ledger.ts'

const START = 'The boat race starts at 5.\nMeet near the old bridge.\nBring water.'
export const BRANCH: BranchId = 'c0ffee000001'
export const BRANCH_NAME = 'new plan'
export const nameOf = (id: BranchId): string => (id === BRANCH ? BRANCH_NAME : MAIN_NAME)

export interface StoryPage {
  author: string
  branch: BranchId
  doc: Y.Doc
  recorder: Recorder
}

export class BranchStory {
  readonly owner: Owner
  readonly main: StoryPage
  branch: StoryPage | null = null
  preview: MergePreview | null = null
  private readonly ledger = new Ledger()

  static async create(): Promise<BranchStory> {
    return new BranchStory(await createOwnerKey())
  }
  private constructor(owner: Owner) {
    this.owner = owner
    this.main = this.page('Asha', MAIN)
    announceOwner(this.main.doc, owner, 'Asha', NOTE)
    textOf(this.main.doc).insert(0, START)
    addCommit(this.main.recorder, 'First plan')
  }

  private page(author: string, branch: BranchId, copyOf?: Y.Doc): StoryPage {
    const doc = createDoc()
    if (copyOf) Y.applyUpdate(doc, Y.encodeStateAsUpdate(copyOf), 'remote')
    // Everybody is online all the time: that two people were on different branches is enough for a clash.
    const recorder = new Recorder(doc, { author, docId: this.owner.docId, branch, isOnline: () => true })
    this.ledger.follow(doc)
    return { author, branch, doc, recorder }
  }

  startBranch(): StoryPage {
    this.main.recorder.closeNote()
    return (this.branch = this.page('Ravi', BRANCH, this.main.doc))
  }

  /** Both change the time, which clashes, and something else, which does not. Makes one edit at a time and says what it was. */
  *edits(): Generator<string> {
    const { main, branch } = this
    if (!branch) return
    replace(branch, 'old bridge', 'market')
    yield 'Ravi changes the meeting place on the branch. Main stays as it is.'
    replace(branch, '5', '7')
    addCommit(branch.recorder, 'Later, at the market')
    yield 'Ravi changes the time to 7, and commits.'
    replace(main, '5', '6')
    yield 'Meanwhile Asha changes the time on main to 6.'
    replace(main, 'water', 'water and hats')
    addCommit(main.recorder, 'At 6, with hats')
    yield 'Asha adds hats, and commits.'
  }

  startMerge(): MergePreview {
    const { doc, recorder } = this.branch!
    recorder.closeNote()
    this.preview = new MergePreview({ into: this.main.recorder, docId: this.owner.docId, from: { id: BRANCH, name: BRANCH_NAME }, source: Y.encodeStateAsUpdate(doc) })
    this.ledger.follow(this.preview.doc)
    return this.preview
  }

  /** Merges if nothing is left to choose. */
  async merge(): Promise<boolean> {
    const { preview } = this
    if (!preview) return false
    preview.recorder.closeNote()
    if ((await new OwnerPolicy(preview.doc, this.owner.docId).clashes()).length) return false
    preview.finish()
    this.preview = null
    return true
  }

  /** The commits of both branches together. The real editor only has those of the branch it has open. */
  commits(): Commit[] {
    const all = createDoc()
    for (const page of [this.main, this.branch]) if (page) Y.applyUpdate(all, Y.encodeStateAsUpdate(page.doc))
    return commitsOf(all)
  }

  /** Looks in main for every edit made on either branch and in the preview. */
  check(): Result {
    for (const page of [this.main, this.branch]) page?.recorder.closeNote()
    return this.ledger.check(new Map([[MAIN_NAME, this.main.doc]]))
  }
}

/** One edit, with a note of its own, as when the app sends it. */
function replace({ doc, recorder }: StoryPage, old: string, text: string): void {
  recorder.closeNote()
  const at = textOf(doc).toString().indexOf(old)
  if (at < 0) return // a visitor has changed it already
  doc.transact(() => {
    textOf(doc).delete(at, old.length)
    textOf(doc).insert(at, text)
  })
  recorder.closeNote()
}
