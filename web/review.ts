// The Review folder, for the owner and co-owners: what others changed since they last looked, to keep or to undo.
// What was kept is remembered on this device only. An undo is an ordinary edit.
import { EditorView } from '@codemirror/view'
import type * as Y from 'yjs'
import type { Clash } from '../core/clashes.ts'
import { MERGE } from '../core/merge.ts'
import type { OwnerPolicy } from '../core/policy.ts'
import type { Recorder, NoteStorage } from '../core/recorder.ts'
import { Reviewed, undoChanges, type ReviewItem } from '../core/review.ts'
import { element, inkOf, make, setText, show } from './dom.ts'
import { faceOf } from './people.ts'
import { brief, showMarks } from './marks.ts'
import { editText } from './rich.ts'

const AT_FIRST = 60 // changes in the list
const LONGEST = 280 // letters of one of them

export interface ReviewOptions {
  doc: Y.Doc
  view: EditorView
  recorder: Recorder
  policy: OwnerPolicy
  storage: NoteStorage
  slot: string
  /** Whether this person may settle clashes, and whether they may change the text now. */
  mayReview: () => boolean
  mayWrite: () => boolean
  /** The server's copy has arrived, so what is here now is a fair place to start from. */
  loaded: () => boolean
}
type Act = 'keep' | 'undo'

export function reviewPanel({ doc, view, recorder, policy, storage, slot, mayReview, mayWrite, loaded }: ReviewOptions): { look: (clashes: Clash[]) => void; update: () => void } {
  const folder = element<HTMLDetailsElement>('review')
  const list = element('review-list')
  let seen: Reviewed | null = null
  let items: ReviewItem[] = []
  let touching: Clash[] = []
  let limit = AT_FIRST
  let changes = 0 // how often the document has changed
  let drawn = ''

  doc.on('update', () => changes++)
  // A merge made on this page was looked at in its own window.
  doc.on('afterTransaction', (transaction: Y.Transaction) => {
    if (transaction.origin !== MERGE || !seen) return
    seen.keepAllOf(transaction)
    keep()
  })
  const keep = () => {
    try {
      storage.setItem(slot, String(seen))
    } catch (error) {
      console.error(error) // full: the same changes will be shown again next time
    }
  }

  /** Works out the list again. Does nothing if the text changed meanwhile, as another look is then on its way. */
  async function look(clashes: Clash[]): Promise<void> {
    const at = changes
    const settles = await policy.validPicks()
    if (at !== changes) return
    if (!mayReview()) items = []
    else {
      if (!seen) {
        seen = Reviewed.read(storage.getItem(slot), doc) ?? (loaded() ? Reviewed.upToNow(doc) : null)
        if (!seen) return
        keep()
      }
      items = seen.changes(doc, settles, clashes)
      if (!items.length && !clashes.length && seen.tidy(doc)) keep()
    }
    touching = clashes
    draw()
  }

  /** Keeps or undoes the changes with these IDs, as they are now. */
  async function decide(act: Act, ids: string[]): Promise<void> {
    for (let tries = 0; tries < 5; tries++) {
      recorder.closeNote()
      const at = changes
      const clashes = await policy.clashes()
      const settles = await policy.validPicks()
      if (at !== changes || !seen) continue
      const wanted = seen.changes(doc, settles, clashes).filter(({ id }) => ids.includes(id))
      if (act === 'undo') {
        if (!mayWrite() || !wanted.length) return
        recorder.undoing(wanted[0]!.author, () => editText(view, (text) => undoChanges(text, wanted)))
      }
      seen.keep(wanted)
      keep()
      return look(await policy.clashes())
    }
  }

  function draw(): void {
    show('review', mayReview())
    show('review-open', mayReview() && items.length > 0)
    setText('review-count', items.length ? `${items.length}` : '')
    setText('review-open', `Review ${items.length}`)
    element('review-open').setAttribute('aria-label', items.length === 1 ? 'Review 1 change' : `Review ${items.length} changes`)
    element('review-open').setAttribute('aria-pressed', `${folder.open}`)
    // A mark that touches an open clash and changes later would draw its box again, and lose a half typed answer.
    const clear = ({ parts }: ReviewItem) => !parts.some(({ from, to }) => touching.some(({ visible }) => from <= visible.from + visible.len && visible.from <= to))
    if (!folder.open || !mayReview()) return showMarks(view, [])
    showMarks(view, items.filter(clear))
    const now = JSON.stringify([items.map((item) => [item.id, item.author, lineOf(item)]), limit, mayWrite()])
    if (now === drawn) return
    drawn = now
    setText('review-note', items.length ? 'Keep what is fine and undo the rest. Nobody has to wait for you.' : 'Nothing new. What others add or remove from now on shows up here.')
    sumUp()
    const focus = focusedButton()
    list.replaceChildren(...rows())
    focus?.()
  }

  /** Who changed how much, above the list. */
  function sumUp(): void {
    const people = [...new Set(items.map(({ author }) => author))]
    const sum = element('review-sum')
    sum.hidden = !items.length
    sum.querySelector('.faces')!.replaceChildren(...people.slice(0, 5).map(faceOf))
    const line = sum.querySelector('p')!
    line.replaceChildren(make('strong', '', items.length === 1 ? '1 change' : `${items.length} changes`), ` by ${people.length === 1 ? people[0] : `${people.length} people`}`)
  }
  const lineOf = ({ parts }: ReviewItem) => view.state.doc.lineAt(Math.min(parts[0]!.from, view.state.doc.length)).number

  function rows(): HTMLElement[] {
    const people = new Map<string, ReviewItem[]>()
    for (const item of items) people.set(item.author, [...(people.get(item.author) ?? []), item])
    let room = limit
    const sections: HTMLElement[] = []
    for (const [author, theirs] of people) {
      if (room <= 0) break
      const section = make('section', inkOf(author))
      section.setAttribute('aria-label', `Changes by ${author}`)
      const top = make('header')
      top.append(faceOf(author), make('h3', '', author), make('span', 'count', theirs.length === 1 ? '1 change' : `${theirs.length} changes`))
      if (theirs.length > 1) top.append(buttons(theirs.map(({ id }) => id), 'all', `all changes by ${author}`))
      const rowsOfOne = make('ul')
      rowsOfOne.append(...theirs.slice(0, room).map(row))
      room -= theirs.length
      section.append(top, rowsOfOne)
      sections.push(section)
    }
    if (items.length > limit) {
      const more = button('', `Show all ${items.length}`, () => {
        limit = Infinity
        draw()
      })
      sections.push(more)
    }
    if (people.size > 1) sections.push(button('main keep-everything', 'Keep everything', () => decide('keep', items.map(({ id }) => id))))
    return sections
  }

  function row(item: ReviewItem): HTMLElement {
    const has = (kind: string) => item.parts.some((part) => part.kind === kind)
    const [kind, says] = has('added') && has('removed') ? ['replaced', 'Replaced'] : has('added') ? ['added', 'Added'] : ['removed', 'Removed']
    const line = make('li', kind)
    const about = make('p', 'about')
    about.append(make('b', '', says), make('span', 'line-number', `line ${lineOf(item)}`))
    if (item.offline) about.append(make('span', 'offline', 'offline'))
    // The same words as in the text. Parts of one kind that lie side by side belong together.
    const what = button('change', '', () => goTo(item.id))
    what.title = 'Show in the text'
    for (const kind of ['removed', 'added'] as const) {
      const text = item.parts.filter((part) => part.kind === kind).map((part) => part.text).join(' ')
      if (text) what.append(make(kind === 'added' ? 'ins' : 'del', '', brief({ kind, text }, LONGEST)), ' ')
    }
    const words = what.textContent!.trim().slice(0, 60)
    what.setAttribute('aria-label', `Show in the text: ${item.parts.map(({ kind, text }) => `${kind} ${brief({ kind, text }, LONGEST)}`).join(', ')}`)
    line.append(about, what, buttons([item.id], '', words))
    return line
  }

  function buttons(ids: string[], all: string, about: string): HTMLElement {
    const pair = make('span', 'buttons')
    for (const act of mayWrite() ? (['keep', 'undo'] as const) : (['keep'] as const)) {
      const label = `${act === 'keep' ? 'Keep' : 'Undo'}${all && ` ${all}`}`
      const made = button(act, label, () => decide(act, ids))
      made.setAttribute('aria-label', `${label}: ${about}`)
      pair.append(made)
    }
    return pair
  }
  function button(look: string, label: string, act: () => unknown): HTMLElement {
    const made = make('button', look, label)
    made.setAttribute('type', 'button')
    made.addEventListener('click', () => void Promise.resolve(act()).catch(console.error))
    return made
  }

  /** For someone using the keyboard: afterwards the focus goes to the same button of the change that took its place. */
  function focusedButton(): (() => void) | null {
    const active = document.activeElement
    if (!(active instanceof HTMLElement) || !list.contains(active)) return null
    const where = active.closest('li') ? 'li' : 'header'
    const alike = () => [...list.querySelectorAll<HTMLElement>(`${where} button.${active.classList[0] ?? 'keep'}`)]
    const place = alike().indexOf(active)
    return () => (alike()[place] ?? alike().at(-1) ?? folder.querySelector('summary'))?.focus({ preventScroll: true })
  }

  function goTo(id: string): void {
    const part = items.find((item) => item.id === id)?.parts[0]
    if (part) view.dispatch({ effects: EditorView.scrollIntoView(Math.min(part.from, view.state.doc.length), { y: 'center' }) })
  }

  folder.addEventListener('toggle', () => {
    drawn = ''
    limit = AT_FIRST
    draw()
  })
  element('review-open').addEventListener('click', () => {
    folder.open = !folder.open
    if (folder.open) folder.querySelector('summary')!.focus()
  })
  return { look: (clashes) => void look(clashes).catch(console.error), update: draw }
}
