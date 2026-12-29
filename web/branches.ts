// The Branches window: which branches there are, going to one, starting one, and bringing in what is new on the
// branch this one came from. The server checks every request again.
import { branchName, cleanBranchName, MAIN, MAIN_NAME, MOST_OPEN, placeOf, type BranchId, type BranchInfo } from '../core/branches.ts'
import type { Ask, FromServer } from '../core/roles.ts'
import type { Access } from './access.ts'
import { element, make, setText, show } from './dom.ts'

export interface BranchesOptions {
  docId: string
  here: BranchId
  access: Access
  /** Sends everything typed so far, then asks. */
  ask: (ask: Ask) => void
  /** Finishes when what was typed here is stored on the server, or soon, if that does not work. */
  settled: () => Promise<void>
  /** Opens the Merge window for a branch. */
  merge: (from: BranchId) => void
}

/** A branch to merge as soon as the branch it goes into has loaded. */
const TO_MERGE = 'to-merge'

export function branchesPanel({ docId, here, access, ask, settled, merge }: BranchesOptions): { update: () => void; receive: (message: FromServer) => void; review: (branch: BranchId) => void } {
  const dialog = element<HTMLDialogElement>('branches-window')
  const name = element<HTMLInputElement>('branch-name')
  let shown = ''

  const go = async (branch: BranchId) => {
    await settled()
    location.hash = placeOf(docId, branch) // main.ts loads the page again when this changes
  }
  /** Merging settles clashes, so it is for the same people. */
  const mayMerge = () => access.online && access.mayWrite && !!access.signer
  const button = (label: string, about: string, act: () => void) => {
    const made = make('button', '', label)
    made.setAttribute('type', 'button')
    made.setAttribute('aria-label', `${label}: ${about}`)
    made.addEventListener('click', act)
    return made
  }

  function row({ id, name, parent, by, closed, mayClose }: BranchInfo, online: boolean): HTMLElement {
    const item = make('li')
    const about = make('div', 'about')
    about.append(make('strong', '', name))
    about.append(make('span', 'details', id === MAIN ? 'where every branch starts' : `from ${branchName(access.branches, parent)}, made by ${by}`))
    item.append(about)
    if (id === here) item.append(make('span', 'here', 'You are here'))
    else item.append(button('Open', name, () => void go(id)))
    if (parent === here && id !== MAIN && !closed && mayMerge()) {
      item.append(button('Merge...', name, () => {
        dialog.close()
        merge(id)
      }))
    }
    if (mayClose && online) item.append(button(closed ? 'Open again' : 'Close branch', name, () => ask({ ask: 'close', id, closed: !closed })))
    return item
  }

  const update = () => {
    const { branches } = access
    const online = !!access.state && access.online
    const current = branches.find(({ id }) => id === here)
    setText('branches-open', `Branch: ${branchName(branches, here)}`)
    element('branches-open').classList.toggle('away', here !== MAIN) // a phone shows the name only then
    const now = JSON.stringify([branches, online, access.mayWrite, access.mayBranch, mayMerge()])
    mergeWanted()
    if (now === shown) return // so that nobody loses the button they are on
    shown = now
    const main: BranchInfo = { id: MAIN, name: MAIN_NAME, parent: MAIN, by: '', closed: false, mayClose: false }
    const closed = branches.filter((branch) => branch.closed)
    element('branch-list').replaceChildren(...[main, ...branches.filter((branch) => !branch.closed)].map((branch) => row(branch, online)))
    element('closed-list').replaceChildren(...closed.map((branch) => row(branch, online)))
    show('closed-branches', closed.length > 0)
    show('branches-offline', !online)
    show('update-part', online && access.mayWrite && !!current)
    setText('update-from', `Update from ${current ? branchName(branches, current.parent) : MAIN_NAME}`)
    setText('merge-into', `Merge into ${current ? branchName(branches, current.parent) : MAIN_NAME}...`)
    show('merge-into', mayMerge())
    show('merge-note', !mayMerge())
    show('new-branch', online && access.mayBranch)
    setText('branch-start', `It starts as a copy of ${branchName(branches, here)}. What people write on it stays there.`)
  }

  /** Merging happens on the branch that changes, so this page may have been opened for it. */
  function mergeWanted(): void {
    const wanted = sessionStorage.getItem(TO_MERGE)
    // The page that is being left must not take it.
    if (!wanted || !mayMerge() || !access.branches.some(({ id, parent }) => id === wanted && parent === here)) return
    sessionStorage.removeItem(TO_MERGE)
    merge(wanted)
  }

  /** Starts a merge on the page of the branch it goes into. */
  function review(branch: BranchId): void {
    const parent = access.branches.find(({ id }) => id === branch)?.parent
    if (parent === undefined) return
    if (parent === here) return merge(branch)
    sessionStorage.setItem(TO_MERGE, branch)
    void go(parent)
  }

  function receive(message: FromServer): void {
    if ('branched' in message) void go(message.branched)
    else if ('refused' in message) {
      setText('branch-result', message.refused === 'many' ? `There can be ${MOST_OPEN} open branches. Close one that is finished first.` : 'There is an open branch with that name already. Choose another name.')
    } else if ('unmerged' in message) {
      setText('merge-state', `Merged, but somebody changed ${branchName(access.branches, message.unmerged)} at the same moment. It stays open, so that you can merge the rest.`)
    } else if ('updated' in message) {
      setText('branch-result', message.updated ? `${element('update-from').textContent!.replace('Update', 'Updated')}. If you both changed the same words, they are marked in the text.` : 'Nothing new to bring in.')
    }
  }

  element('branches-open').addEventListener('click', () => {
    setText('branch-result', '')
    dialog.showModal()
  })
  element('branches-close').addEventListener('click', () => dialog.close())
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close() // outside the window
  })
  element('new-branch').addEventListener('submit', (event) => {
    event.preventDefault()
    const wanted = cleanBranchName(name.value)
    if (wanted) ask({ ask: 'branch', name: wanted })
  })
  element('update-from').addEventListener('click', () => ask({ ask: 'update' }))
  element('merge-into').addEventListener('click', () => review(here))
  return { update, receive, review }
}
