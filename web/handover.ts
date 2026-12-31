// "Hand over my changes" and "Bring in changes": merging with someone nearby, with no internet and no server.
import * as Y from 'yjs'
import { branchName, type BranchId, type BranchInfo } from '../core/branches.ts'
import { HANDED, HandoverError, LARGEST_HANDOVER, lookAtHandover, readHandover, writeHandover, type Handover } from '../core/handover.ts'
import { readProposal } from '../core/proposal.ts'
import type { Recorder } from '../core/recorder.ts'
import { titleOf } from '../core/title.ts'
import { element, make, show } from './dom.ts'
import { describeEdit } from './history.ts'
import { download, fileName } from './toolbar.ts'

const MOST_SHOWN = 200 // edits in the preview

export interface HandoverOptions {
  doc: Y.Doc
  recorder: Recorder
  docId: string
  branch: BranchId
  branches: () => readonly BranchInfo[]
  mayWrite: () => boolean
  /** Whether this person may settle clashes, and so may pass on a choice somebody made. */
  settles: () => boolean
  title: () => string
}

export function handover({ doc, recorder, docId, branch, branches, mayWrite, settles, title }: HandoverOptions) {
  const dialog = element<HTMLDialogElement>('handover-window')
  const content = element('handover-content')
  const action = element<HTMLButtonElement>('handover-do')
  let work: () => void = () => {}

  const open = (heading: string, parts: HTMLElement[], label: string | null, then: () => void = () => {}) => {
    element('handover-title').textContent = heading
    content.replaceChildren(...parts)
    action.textContent = label ?? ''
    show('handover-do', label !== null)
    work = then
    if (!dialog.open) dialog.showModal()
  }
  const problem = (words: string) => open('Bring in changes', [make('p', '', words)], null)

  action.addEventListener('click', () => work())
  element('handover-close').addEventListener('click', () => dialog.close())

  function save(): void {
    open(
      'Hand over my changes',
      [
        make('p', '', 'Save a file of your copy and give it to the other person, for example on a USB stick or by Bluetooth. They open this document and choose File, then Bring in changes.'),
        make('p', '', 'The file holds the whole document with its history, including deleted text. Give it only to people who may read all of that.'),
      ],
      'Save file',
      () => {
        recorder.closeNote() // so that what was just typed says who typed it
        const name = fileName(titleOf(title()) || 'document')
        download(writeHandover(docId, branch, doc), 'application/octet-stream', `${name}.variorum`)
        dialog.close()
      },
    )
  }

  /** Why these changes cannot be brought in, or null. Asked again when accepting, as things may have changed. */
  function refusal(incoming: Handover): string | null {
    if (incoming.docId !== docId) return 'That file is of another document. Open that document first.'
    if (incoming.branch !== branch) return `That file is of ${branchName(branches(), incoming.branch)}. Go there first, then bring it in.`
    if (!mayWrite()) return 'You cannot change this text, so you cannot bring changes into it.'
    const { adds, picks } = lookAtHandover(doc, incoming.state)
    if (!adds) return 'You already have everything in that file.'
    if (picks && !settles()) return 'That file holds a choice between versions that you do not have yet. Only the owner or a co-owner can bring it in.'
    return null
  }

  function preview(incoming: Handover): void {
    recorder.closeNote()
    const why = refusal(incoming)
    if (why) return problem(why)
    const { edits, unexplained } = readProposal(doc, incoming.state)
    const list = make('ul')
    list.append(...edits.slice(-MOST_SHOWN).map((edit) => describeEdit(edit)))
    const parts = [make('p', '', 'These changes are in the file. Names in it are not verified.'), list]
    if (edits.length > MOST_SHOWN) parts.splice(1, 0, make('p', '', `The last ${MOST_SHOWN} of ${edits.length} are shown.`))
    if (unexplained) parts.unshift(make('p', '', 'This changes text without saying what it changed, which this app never does. Do not bring it in unless you expected it.'))
    open('Bring in changes', parts, 'Bring them in', () => {
      recorder.closeNote() // before anything from others arrives
      const now = refusal(incoming)
      if (now) return problem(now)
      Y.applyUpdate(doc, incoming.state, HANDED)
      dialog.close()
    })
  }

  return {
    save,
    choose(): void {
      const chooser = document.createElement('input')
      chooser.type = 'file'
      chooser.accept = '.variorum'
      chooser.addEventListener('change', async () => {
        const file = chooser.files?.[0]
        if (!file) return
        try {
          if (file.size > LARGEST_HANDOVER) throw new HandoverError('That file is too large. The most is 16 MB.')
          preview(readHandover(new Uint8Array(await file.arrayBuffer())))
        } catch (error) {
          if (!(error instanceof HandoverError)) console.error(error)
          problem(error instanceof HandoverError ? error.message : 'That file could not be read.')
        }
      })
      chooser.click()
    },
  }
}
