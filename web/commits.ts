// The Commits panel, and the window that compares two moments and goes back to one.
import type * as Y from 'yjs'
import { addCommit, BEFORE_ALL, changesBetween, commitsOf, hasCommits, hasUncommitted, LONGEST_MESSAGE, restore, type Change, type Commit, type Moment } from '../core/commits.ts'
import { branchName, MAIN, type BranchInfo } from '../core/branches.ts'
import type { OwnerPolicy } from '../core/policy.ts'
import type { Recorder } from '../core/recorder.ts'
import { element, inkOf, make, setText, show } from './dom.ts'
import { commitGraph } from './graph.ts'
import { shown } from './history.ts'
import { flyInto } from './motion.ts'

const DELAY = 400
const NOW = 'now'
const START = 'start'
const LONG = 160 // letters of unchanged text shown in full
const EDGE = 60 // letters kept at each end of a longer stretch

export interface CommitsOptions {
  doc: Y.Doc
  recorder: Recorder
  policy: OwnerPolicy
  mayWrite: () => boolean
  branches: () => readonly BranchInfo[]
  /** Changes the text as one step that can be undone. */
  edit: (work: (text: Y.Text) => void) => void
}

export function commitsPanel({ doc, recorder, policy, mayWrite, branches, edit }: CommitsOptions): { update: () => void } {
  const panel = element<HTMLDetailsElement>('commits')
  const message = element<HTMLInputElement>('commit-message')
  const dialog = element<HTMLDialogElement>('compare')
  const from = element<HTMLSelectElement>('compare-from')
  const to = element<HTMLSelectElement>('compare-to')
  const graph = commitGraph(element('commit-graph'), element('commit-list'), element('graph-legend'))
  const nameOf = (id: string) => branchName(branches(), id)
  let commits: Commit[] = []
  let listed = '' // which commits the list shows
  let timer: ReturnType<typeof setTimeout> | undefined
  message.maxLength = LONGEST_MESSAGE

  const momentOf = (point: string): Moment =>
    point === NOW ? null : point === START ? BEFORE_ALL : (commits.find(({ id }) => id === point)?.moment ?? BEFORE_ALL)

  const draw = () => {
    if (!panel.open && !dialog.open) return
    commits = commitsOf(doc)
    const key = [mayWrite(), ...branches().map(({ id, closed }) => `${id} ${closed}`), ...commits.map(({ id }) => id)].join()
    if (key !== listed) list()
    listed = key
    show('commit-form', mayWrite())
    if (dialog.open) compare()
  }

  /** Draws the list again. Someone using it with the keyboard stays on the same button. */
  function list(): void {
    const rows = [...commits].reverse().map(row)
    if (!rows.length) rows.push(make('li', '', 'No commits yet.'))
    const { activeElement } = document
    const holder = activeElement?.closest<HTMLElement>('#commit-list li')
    const place = holder ? [...holder.querySelectorAll('button')].indexOf(activeElement as HTMLButtonElement) : -1
    element('commit-list').replaceChildren(...rows)
    if (holder) rows.find((item) => item.dataset.id === holder.dataset.id)?.querySelectorAll('button')[place]?.focus()
    graph(commits, [MAIN, ...branches().map(({ id }) => id)], nameOf)
    show('graph-note', branches().some(({ id, closed }) => !closed && id !== recorder.branch))
  }

  function row(commit: Commit): HTMLElement {
    const item = make('li', commit.kind)
    item.dataset.id = commit.id
    const who = make('p', 'who')
    who.append(make('strong', inkOf(commit.author), commit.author))
    if (commit.branch !== (recorder.branch || undefined)) who.append(` on ${nameOf(commit.branch ?? MAIN)}`)
    const see = make('button', '', 'See changes')
    see.setAttribute('aria-label', `See changes in ${commit.message}`)
    see.addEventListener('click', () => open(commit.parents[0] ?? START, commit.id))
    const buttons = make('p', 'buttons')
    buttons.append(see)
    if (mayWrite()) {
      const back = make('button', '', 'Restore...')
      back.setAttribute('aria-label', `Restore ${commit.message}`)
      back.addEventListener('click', () => open(NOW, commit.id))
      buttons.append(back)
    }
    item.append(make('p', 'message', commit.message), who, buttons)
    return item
  }

  function open(first: string, second: string): void {
    commits = commitsOf(doc)
    fill(from, first)
    fill(to, second)
    setText('compare-result', '')
    dialog.showModal()
    compare()
  }

  function fill(select: HTMLSelectElement, chosen: string): void {
    const names = [...commits].reverse().map(({ id, message, author }) => new Option(`${message} (${author})`, id))
    select.replaceChildren(new Option('Now', NOW), ...names, new Option('Before anything was typed', START))
    select.value = chosen
  }

  function compare(): void {
    const changes = changesBetween(doc, momentOf(from.value), momentOf(to.value))
    const differs = changes.some(({ kind }) => kind !== 'same')
    element('compare-text').replaceChildren(...(differs ? drawChanges(changes) : [make('p', '', 'These two are the same.')]))
    const goesBack = mayWrite() && from.value === NOW && commits.some(({ id }) => id === to.value)
    show('restore-part', goesBack && differs)
  }

  async function goBack(): Promise<void> {
    const commit = commits.find(({ id }) => id === to.value)
    if (!commit || !mayWrite()) return
    recorder.closeNote()
    if ((await policy.clashes()).length) {
      return setText('compare-result', 'Some words still have more than one version. Once the owner has chosen, you can restore.')
    }
    if (hasUncommitted(doc)) addCommit(recorder, `Before restoring "${commit.message}"`)
    edit((text) => restore(text, commit.moment))
    addCommit(recorder, `Restored "${commit.message}"`, 'restore')
    dialog.close()
    setText('commit-result', `Restored "${commit.message}". Nothing was erased: the text from before is a commit too.`)
    panel.open = true
    draw()
  }

  element('commit-form').addEventListener('submit', (event) => {
    event.preventDefault()
    const text = message.value.trim()
    if (!text || !mayWrite()) return
    if (!hasUncommitted(doc)) return setText('commit-result', 'Nothing has changed since the last commit.')
    addCommit(recorder, text)
    flyInto(element('editor'), panel.querySelector('summary')!)
    message.value = ''
    setText('commit-result', `Committed "${text}".`)
    draw()
  })
  element('restore').addEventListener('click', () => void goBack().catch(console.error))
  element('compare-close').addEventListener('click', () => dialog.close())
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close() // outside the window
  })
  for (const select of [from, to]) {
    select.addEventListener('change', () => {
      setText('compare-result', '')
      compare()
    })
  }
  panel.addEventListener('toggle', draw)
  // Once something was committed, a second loose sheet lies under the page (styles/editor.css).
  const pile = () => element('editor').classList.toggle('committed', hasCommits(doc))
  doc.on('update', pile)
  pile()
  doc.on('update', () => {
    clearTimeout(timer)
    timer = setTimeout(draw, DELAY)
  })
  return { update: draw }
}

export const drawChanges = (changes: Change[]): HTMLElement[] => changes.map(draws)

const TAGS = { same: 'span', added: 'ins', removed: 'del', formatted: 'mark' } as const

/** One stretch of the comparison. Long unchanged text is shortened, so that the changes can be found. */
function draws({ kind, text, author }: Change): HTMLElement {
  if (kind === 'same') return make('span', '', shorten(shown(text, true)))
  const part = make('span')
  part.append(make(TAGS[kind], '', shown(text)))
  part.append(make('span', 'by', kind === 'formatted' ? ' (new look)' : ` (${author})`))
  if (kind === 'added' && text.endsWith('\n')) part.append('\n')
  return part
}

function shorten(text: string): string {
  const letters = [...text] // whole emoji
  if (letters.length <= LONG) return text
  // Between two words, if there is a space near.
  const start = letters.slice(0, EDGE).join('').replace(/(?<=\s)\S{1,20}$/, '').trimEnd()
  const end = letters.slice(-EDGE).join('').replace(/^\S{1,20}(?=\s)/, '').trimStart()
  return `${start} [...] ${end}`
}
