// The Merge window: what merging a branch would change here, the clashes to settle first, and the merge itself.
import { branchName, type BranchId } from '../core/branches.ts'
import type { BranchTexts } from './branch-text.ts'
import { inkOfBranch } from './branches.ts'
import { MergePreview } from '../core/merge.ts'
import { OwnerPolicy } from '../core/policy.ts'
import type { Recorder } from '../core/recorder.ts'
import type { Ask } from '../core/room-messages.ts'
import type { Access } from './access.ts'
import { setClashes } from './clash-box.ts'
import { watchClashes } from './clashes.ts'
import { drawChanges } from './commits.ts'
import { element, inkOf, setText, show } from './dom.ts'
import { createEditor, setEditable } from './editor.ts'
import { PresenceClient } from './presence.ts'
import { say } from './news.ts'
import { soak } from './soak.ts'
import { carriedSheet, onThePage, pageOnScreen } from './travel.ts'
import { bringIn, tieTo } from './merge-line.ts'
import { EditorView } from '@codemirror/view'

export interface MergeWindowOptions {
  recorder: Recorder
  docId: string
  here: BranchId
  access: Access
  ask: (ask: Ask) => void
  settled: () => Promise<void>
  onMerged: () => void
  texts: BranchTexts
  /** The page that a branch is merged into. */
  page: EditorView
}
/** ms to wait for the branch before the window opens without it: longer if its sheet lies on the page already */
const SOON = 400
const LATER = 4000

export function mergeWindow({ recorder, docId, here, access, ask, settled, onMerged, texts, page }: MergeWindowOptions): { start: (from: BranchId) => void } {
  const dialog = element<HTMLDialogElement>('merge-window')
  const button = element<HTMLButtonElement>('merge')
  let close = () => {} // ends the preview that is open
  let latest = 0
  let untie = () => {} // takes the line between the window and its branch away

  /** The window is the sheet of the branch, lying on the page. It was carried here, or comes along the line now. */
  function open(ink: string): void {
    if (dialog.open) return
    fit()
    const lift = carriedSheet()
    dialog.classList.remove(...[...dialog.classList].filter((name) => name.startsWith('ink-')))
    dialog.classList.add(ink)
    untie = tieTo(dialog, ink, !lift)
    dialog.showModal()
    if (lift) lift()
    else bringIn(dialog)
  }
  const fit = () => {
    const { left, top, width, height } = onThePage(pageOnScreen(page.dom))
    for (const [name, size] of Object.entries({ left, top, width, high: height })) dialog.style.setProperty(`--${name}`, `${size}px`)
  }
  addEventListener('resize', () => dialog.open && fit())

  async function start(id: BranchId): Promise<void> {
    const turn = ++latest
    close()
    const from = { id, name: branchName(access.branches, id) }
    const into = branchName(access.branches, here)
    setText('merge-title', `Merge ${from.name} into ${into}`)
    setText('merge-state', `Getting ${from.name}...`)
    for (const part of ['merge-clashes', 'merge-changes', 'merge-part', 'merge-close-row']) show(part, false)
    const asked = texts.get(id)
    await Promise.race([asked, new Promise((done) => setTimeout(done, document.querySelector('.trip > .carried') ? LATER : SOON))])
    if (turn !== latest) return
    let isHere = false
    void asked.then(() => (isHere = true))
    await null
    if (isHere) setText('merge-state', '')
    open(inkOfBranch(access.branches, id))
    const source = await asked
    if (turn !== latest || !dialog.open) return
    if (!source) return setText('merge-state', `${from.name} could not be loaded. Merging needs internet.`)

    const preview = new MergePreview({ into: recorder, docId, from, source })
    if (!preview.hasNews) return setText('merge-state', `Everything on ${from.name} is in ${into} already.`)
    const policy = new OwnerPolicy(preview.doc, docId)
    const view = createEditor(element('merge-clashes'), preview.doc, { onPick: (clash, text) => void clashes.pick(clash, text).catch(console.error), presence: new PresenceClient(preview.doc, recorder.author) })
    setEditable(view, false)
    let count = 0
    let busy = false
    let closed = false
    const draw = () => {
      show('merge-clashes', count > 0)
      show('merge-changes', !count)
      show('merge-part', true)
      button.disabled = count > 0 || busy
      if (count) return
      const changes = preview.changes()
      const same = changes.every(({ kind }) => kind === 'same')
      element('merge-changes').replaceChildren(...drawChanges(changes))
      show('merge-changes', !same)
      setText('merge-state', same ? `The text of ${into} stays as it is.` : `This is what will change in ${into}. Nothing has changed yet.`)
    }
    const clashes = watchClashes({
      doc: preview.doc,
      recorder: preview.recorder,
      policy,
      signer: () => access.signer,
      onChange: (found) => {
        if (closed) return // the last look comes a moment later, and would write over "Merged."
        const before = count
        count = found.length
        view.dispatch({ effects: [setClashes.of(found), ...(count && count !== before ? [EditorView.scrollIntoView(found[0]!.visible.from, { y: 'center' })] : [])] })
        if (count) setText('merge-state', `${count === 1 ? '1 place was' : `${count} places were`} changed on both sides. Choose a version for each. Nobody else sees this until you merge.`)
        draw()
      },
    })
    // What others do here meanwhile belongs in the preview, which is drawn again once its clashes are known.
    let changed = 0
    const follow = () => {
      changed++
      preview.takeTarget()
    }
    recorder.doc.on('update', follow)

    const merge = async () => {
      if (busy || count) return
      busy = true
      button.disabled = true
      setText('merge-result', '')
      const stop = (why: string) => {
        busy = false
        setText('merge-result', why)
        clashes.look() // which draws everything again
      }
      const now = await texts.get(id)
      if (turn !== latest || !dialog.open) return
      if (!now) return stop('The server could not be reached. Nothing was merged.')
      if (preview.takeSource(now)) return stop(`Somebody changed ${from.name} just now. Look again before you merge.`)
      // Checking picks takes a moment, in which more can arrive.
      for (let seen = -1; seen !== changed; ) {
        seen = changed
        if ((await policy.clashes()).length) return stop('Somebody just changed the same words. Choose a version first.')
      }
      if (turn !== latest || !dialog.open) return
      recorder.doc.off('update', follow)
      const changes = preview.changes() // before it is done, as nothing is new afterwards
      const before = preview.finish()
      const alsoClose = element<HTMLInputElement>('merge-close-branch').checked
      const ink = inkOfBranch(access.branches, id)
      const play = soak(page, dialog, element('merge-changes'), changes, { name: from.name, ink }, inkOf)
      onMerged()
      dialog.close()
      // On a phone the message would lie over the very words that are coming in.
      setTimeout(() => say(ink, 'Merged.', ` ${into} now has everything from ${from.name}.${before ? ` To go back, restore "${before}" under Commits.` : ''}`), play())
      await settled()
      ask({ ask: 'merged', id, close: alsoClose })
    }
    button.addEventListener('click', merge)
    close = () => {
      close = () => {}
      closed = true
      button.removeEventListener('click', merge)
      recorder.doc.off('update', follow)
      view.destroy()
      preview.doc.destroy()
      setText('merge-result', '')
    }
    show('merge-close-row', access.branches.some((branch) => branch.id === id && branch.mayClose))
    preview.recorder.closeNote()
    clashes.look()
  }

  element('merge-cancel').addEventListener('click', () => dialog.close())
  dialog.addEventListener('close', () => {
    latest++
    untie()
    close()
  })
  return { start: (from) => void start(from).catch(console.error) }
}
