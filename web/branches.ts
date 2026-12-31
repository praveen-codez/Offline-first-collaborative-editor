// The Branches window: a map of all branches with who is on each of them, the way to one, starting one, and bringing
// in what is new on the branch this one came from. The owner also sets the rules here. The server checks every
// request again.
import * as Y from 'yjs'
import { branchName, cleanBranchName, MAIN, MAIN_NAME, MOST_OPEN, placeOf, type BranchId, type BranchInfo } from '../core/branches.ts'
import { createDoc, notesOf, textOf } from '../core/doc.ts'
import type { Ask, FromServer } from '../core/room-messages.ts'
import { titleOf, wordsAfterTitle } from '../core/title.ts'
import type { Access } from './access.ts'
import { drawMap, inMapOrder } from './branch-map.ts'
import type { BranchTexts } from './branch-text.ts'
import { element, inkOf, make, setText, show } from './dom.ts'
import { faceOf } from './people.ts'
import { say } from './news.ts'
import { setOff, type Stop, type Trip } from './travel.ts'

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
  texts: BranchTexts
}
export interface BranchesPanel {
  update: () => void
  receive: (message: FromServer) => void
  review: (branch: BranchId) => void
  go: (branch: BranchId) => void
  /** Main and every open branch, in the order of the map. */
  all: () => { name: string; isHere: boolean; people: string[]; go: () => void }[]
}

/** A branch to merge as soon as the branch it goes into has loaded. */
const TO_MERGE = 'to-merge'
const MANY = 6 // from here on there is a field to find one

/** A branch has the ink of whoever made it. */
export const inkOfBranch = (branches: readonly BranchInfo[], id: BranchId): string => (id === MAIN ? 'ink-main' : inkOf(branches.find((branch) => branch.id === id)?.by ?? ''))

export function branchesPanel({ docId, here, access, ask, settled, merge, texts }: BranchesOptions): BranchesPanel {
  const dialog = element<HTMLDialogElement>('branches-window')
  const name = element<HTMLInputElement>('branch-name')
  const find = element<HTMLInputElement>('branch-find')
  const list = element('branch-list')
  const protect = element<HTMLInputElement>('protect-here')
  const ownersOnly = element<HTMLInputElement>('owners-branch')
  let shown = ''
  let leaving = false
  /** The branch whose inside is open, and what was found there. */
  let inside: { id: BranchId; box: HTMLElement } | null = null

  async function go(branch: BranchId, kind?: Trip['kind']): Promise<void> {
    if (leaving) return
    leaving = true
    dialog.close()
    const { branches } = access
    const isUp = (from: BranchId): boolean => from !== MAIN && (parentOf(from) === branch || isUp(parentOf(from)))
    const parentOf = (id: BranchId) => branches.find((one) => one.id === id)?.parent ?? MAIN
    const stop = (id: BranchId): Stop => ({ name: branchName(branches, id), ink: inkOfBranch(branches, id) })
    const trip: Trip = {
      kind: kind ?? (isUp(here) ? 'back' : 'there'),
      from: stop(here),
      to: stop(branch),
      text: access.online && kind !== 'copy' ? texts.get(branch) : Promise.resolve(null),
    }
    await Promise.all([settled(), setOff(trip, element('editor'))])
    location.hash = placeOf(docId, branch) // main.ts loads the page again when this changes
  }
  /** Merging settles clashes, so it is for the same people. */
  const mayMerge = () => access.online && access.mayWrite && !!access.signer
  const button = (label: string, about: string, act: () => void, look = '') => {
    const made = make('button', look, label)
    made.setAttribute('type', 'button')
    made.setAttribute('aria-label', `${label}: ${about}`)
    made.addEventListener('click', act)
    return made
  }
  const peopleOn = (id: BranchId): string[] => {
    const { state } = access
    if (!state || !access.online) return []
    return [...new Set(id === here ? state.here.map((one) => one.name) : state.elsewhere.filter(({ branch }) => branch === id).map((one) => one.name))].sort()
  }
  const askedFor = (id: BranchId) => access.state?.requests.find(({ branch, state }) => branch === id && state === 'open')

  function row({ id, name, parent, by, closed, mayClose }: BranchInfo, online: boolean): HTMLElement {
    const item = make('li', `${inkOfBranch(access.branches, id)}${id === here ? ' is-here' : ''}`)
    item.dataset.id = id
    const head = make('div', 'head')
    const about = make('div', 'about')
    about.append(make('strong', '', name))
    about.append(make('span', 'details', id === MAIN ? 'where every branch starts' : `from ${branchName(access.branches, parent)}, made by ${by}`))
    head.append(about)
    const there = peopleOn(id)
    if (there.length) {
      const faces = make('span', 'faces')
      faces.append(...there.slice(0, 5).map(faceOf), make('span', 'said', `Here now: ${there.join(', ')}`))
      faces.title = there.join(', ')
      head.append(faces)
    }
    const request = askedFor(id)
    if (request) head.append(make('span', 'asked', 'Asks to be merged'))
    if (id === here) head.append(make('span', 'here', 'You are here'))
    else head.append(button('Open', name, () => void go(id), 'main'))
    item.append(head)
    const acts = make('div', 'acts')
    if (online) acts.append(button('Look inside', name, () => void look(id, item)))
    if (parent === here && id !== MAIN && !closed && mayMerge()) {
      acts.append(button('Merge...', name, () => {
        dialog.close()
        merge(id)
      }))
    }
    if (mayClose && online) {
      acts.append(button('Rename', name, () => rename(id, name, acts)))
      acts.append(button(closed ? 'Open again' : 'Close branch', name, () => ask({ ask: 'close', id, closed: !closed })))
    }
    if (acts.childElementCount) item.append(acts)
    if (inside?.id === id) item.append(inside.box)
    return item
  }

  function rename(id: BranchId, now: string, acts: HTMLElement): void {
    const form = make('form', 'fields')
    const field = document.createElement('input')
    field.type = 'text'
    field.maxLength = 40
    field.required = true
    field.value = now
    field.setAttribute('aria-label', `New name for ${now}`)
    form.append(field, make('button', 'main', 'Save name'))
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      setText('branch-result', '')
      const wanted = cleanBranchName(field.value)
      if (wanted && wanted !== now) ask({ ask: 'rename', id, name: wanted })
      form.replaceWith(acts)
    })
    form.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault() // it closes this, and not the window
      form.replaceWith(acts)
    })
    acts.replaceWith(form)
    field.select()
  }

  /** What is on a branch and who wrote it, without going there. */
  async function look(id: BranchId, item: HTMLElement): Promise<void> {
    const wasOpen = inside?.id === id
    inside?.box.remove()
    inside = null
    draw()
    if (wasOpen) return
    const box = make('div', 'inside')
    inside = { id, box }
    box.append(make('p', 'details', 'Getting it...'))
    item.append(box)
    draw()
    const source = await texts.get(id)
    if (inside?.box !== box) return
    if (!source) box.replaceChildren(make('p', 'details', 'It could not be loaded.'))
    else {
      const doc = createDoc()
      Y.applyUpdate(doc, source)
      const text = textOf(doc).toString()
      const edits = new Map<string, number>()
      for (const { author, branch = MAIN } of notesOf(doc).values()) if (branch === id) edits.set(author, (edits.get(author) ?? 0) + 1)
      const page = make('div', 'small-page')
      page.append(make('b', '', titleOf(text) || 'Untitled document'), make('span', '', wordsAfterTitle(text)))
      const wrote = make('div', 'wrote')
      wrote.append(make('p', '', edits.size ? 'Written here' : id === MAIN ? 'Nothing written yet.' : 'Nothing written here yet. It is the same as when it was started.'))
      const most = Math.max(...edits.values())
      for (const [author, count] of [...edits].sort((x, y) => y[1] - x[1])) {
        const line = make('p', `share ${inkOf(author)}`)
        line.style.setProperty('--share', `${count / most}`)
        line.append(faceOf(author), make('span', '', author), make('i'), make('span', 'details', `${count} ${count === 1 ? 'edit' : 'edits'}`))
        wrote.append(line)
      }
      box.replaceChildren(page, wrote)
      doc.destroy()
    }
    draw()
  }

  function draw(): void {
    if (!dialog.open) return
    const cards = [...list.children] as HTMLElement[]
    const wanted = find.value.trim().toLowerCase()
    const branches = open()
    for (const card of cards) card.hidden = !!wanted && !branchName(access.branches, card.dataset.id!).toLowerCase().includes(wanted)
    list.classList.toggle('found', !!wanted) // a plain list, without the map
    show('branch-none', !!wanted && cards.every((card) => card.hidden))
    drawMap(element('branch-map') as unknown as SVGSVGElement, list, wanted ? [] : [MAIN, ...inMapOrder(branches).map(({ id }) => id)].map((id) => ({
      id,
      parent: branches.find((one) => one.id === id)?.parent ?? MAIN,
      look: inkOfBranch(access.branches, id),
      live: peopleOn(id).length > 0,
      asks: !!askedFor(id),
    })), branches.map(({ id }) => id))
  }
  const open = () => access.branches.filter(({ closed }) => !closed)

  const update = () => {
    const { branches, state } = access
    const online = !!state && access.online
    const current = branches.find(({ id }) => id === here)
    setText('branches-open', `Branch: ${branchName(branches, here)}`)
    element('branches-open').classList.toggle('away', here !== MAIN) // a phone shows the name only then
    const now = JSON.stringify([branches, online, access.mayWrite, access.mayBranch, mayMerge(), access.role, state?.protectedMain, state?.ownersBranch, state?.elsewhere, online && state?.here.map(({ name }) => name), state?.requests])
    mergeWanted()
    if (now === shown) return // so that nobody loses the button they are on
    shown = now
    const main: BranchInfo = { id: MAIN, name: MAIN_NAME, parent: MAIN, by: '', closed: false, mayClose: false }
    const closed = branches.filter((branch) => branch.closed)
    const isOwner = access.role === 'owner'
    // Somebody may be giving a branch another name just now.
    const typing = list.querySelector<HTMLElement>('li:has(form)')
    list.replaceChildren(...[main, ...inMapOrder(open())].map((branch, turn) => {
      const item = typing && typing.dataset.id === branch.id ? typing : row(branch, online)
      item.style.setProperty('--turn', `${turn}`)
      return item
    }))
    if (typing?.isConnected) typing.querySelector('input')!.focus()
    element('closed-list').replaceChildren(...closed.map((branch) => row(branch, online)))
    const [others, waiting] = [new Set(state?.elsewhere.map(({ name }) => name)).size, state?.requests.filter((one) => one.state === 'open').length ?? 0]
    setText('branch-summary', [
      `${open().length + 1} ${open().length ? 'open branches' : 'branch'}`,
      online && others ? `${others} ${others === 1 ? 'person' : 'people'} on other branches` : '',
      online && waiting ? `${waiting} waiting to be merged` : '',
    ].filter(Boolean).join(', '))
    show('branch-find', open().length >= MANY)
    show('closed-branches', closed.length > 0)
    show('branches-offline', !online)
    show('update-part', online && access.mayWrite && !!current)
    setText('update-from', `Update from ${current ? branchName(branches, current.parent) : MAIN_NAME}`)
    setText('merge-into', `Merge into ${current ? branchName(branches, current.parent) : MAIN_NAME}...`)
    show('merge-into', mayMerge())
    show('merge-note', !mayMerge())
    show('new-branch', online && access.mayBranch)
    setText('branch-start', `It starts as a copy of ${branchName(branches, here)}. What people write on it stays there.`)
    show('branch-rules', online && isOwner)
    protect.checked = !!state?.protectedMain
    ownersOnly.checked = !!state?.ownersBranch
    draw()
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
    void go(parent, branch === here ? 'carry' : undefined)
  }

  function receive(message: FromServer): void {
    if ('branched' in message) void go(message.branched, 'copy')
    else if ('text' in message) texts.announce(message.text)
    else if ('refused' in message) {
      // Whoever only suggests has not opened the Branch window, where this is said otherwise.
      if (access.suggests && message.refused === 'many') say(inkOfBranch(access.branches, MAIN), 'Not started.', ' Too many people are suggesting changes just now. Try again later.')
      setText('branch-result', message.refused === 'many' ? `There can be ${MOST_OPEN} open branches. Close one that is finished first.` : 'There is an open branch with that name already. Choose another name.')
    } else if ('unmerged' in message) {
      say(inkOfBranch(access.branches, message.unmerged), 'Not all of it.', ` Somebody changed ${branchName(access.branches, message.unmerged)} at the same moment. It stays open, so that you can merge the rest.`)
    } else if ('updated' in message) {
      setText('branch-result', message.updated ? `${element('update-from').textContent!.replace('Update', 'Updated')}. If you both changed the same words, they are marked in the text.` : 'Nothing new to bring in.')
    }
  }

  element('branches-open').addEventListener('click', () => {
    setText('branch-result', '')
    find.value = ''
    dialog.showModal()
    draw()
  })
  element('branches-close').addEventListener('click', () => dialog.close())
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close() // outside the window
  })
  new ResizeObserver(draw).observe(list) // a longer name wraps, or the window gets narrower
  find.addEventListener('input', draw)
  find.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    const first = [...list.children].find((card) => !(card as HTMLElement).hidden) as HTMLElement | undefined
    if (find.value.trim() && first && first.dataset.id !== here) void go(first.dataset.id!)
  })
  protect.addEventListener('change', () => ask({ ask: 'protect', on: protect.checked }))
  ownersOnly.addEventListener('change', () => ask({ ask: 'owners-branch', on: ownersOnly.checked }))
  element('new-branch').addEventListener('submit', (event) => {
    event.preventDefault()
    const wanted = cleanBranchName(name.value)
    if (wanted) ask({ ask: 'branch', name: wanted })
  })
  element('update-from').addEventListener('click', () => ask({ ask: 'update' }))
  element('merge-into').addEventListener('click', () => review(here))
  const all = () => [MAIN, ...inMapOrder(open()).map(({ id }) => id)].map((id) => ({ name: branchName(access.branches, id), isHere: id === here, people: id === here ? [] : peopleOn(id), go: () => void go(id) }))
  return { update, receive, review, go: (branch) => void go(branch), all }
}
