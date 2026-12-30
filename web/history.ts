// The history view: every edit on a line through time, newest first, including text that was deleted or not picked.
import type * as Y from 'yjs'
import { PICTURE } from '../core/format.ts'
import { historyOf, type HistoryEntry } from '../core/history.ts'
import type { OwnerPolicy } from '../core/policy.ts'
import { inkOf, make } from './dom.ts'
import { faceOf } from './people.ts'

const DELAY = 400
const AT_FIRST = 50 // entries
const LONGEST = 170 // letters of one piece, until somebody asks for all of it

/** What the buttons above the list let through. */
const KINDS: Record<string, (entry: HistoryEntry) => boolean> = {
  All: () => true,
  Added: ({ typed, settled }) => typed.length > 0 && !settled,
  Removed: ({ removed, settled }) => removed.length > 0 && !settled,
  Settled: ({ settled }) => settled,
}

/** Fills `list` whenever `panel` is open. */
export function showHistory(panel: HTMLDetailsElement, list: HTMLElement, doc: Y.Doc, policy: OwnerPolicy): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let limit = AT_FIRST
  let latest = 0
  let kind = 'All'
  let person: string | null = null
  const filter = make('div', 'history-filter')
  const kinds = make('div', 'kinds-of-edit')
  const people = make('div', 'people-of-edits')
  filter.append(kinds, people)
  list.before(filter)
  for (const name of Object.keys(KINDS)) {
    const button = make('button', '', name)
    button.addEventListener('click', () => {
      kind = name
      void draw().catch(console.error)
    })
    kinds.append(button)
  }
  /** One round letter for each person. A second click on it shows everyone again. */
  const drawPeople = (names: string[]) => {
    if (person !== null && !names.includes(person)) person = null
    if (names.join('\n') !== [...people.children].map((one) => (one as HTMLElement).title).join('\n')) {
      people.replaceChildren(...names.map((name) => {
        const button = make('button', inkOf(name))
        button.title = name
        button.setAttribute('aria-label', `Only edits by ${name}`)
        button.append(faceOf(name))
        button.addEventListener('click', () => {
          person = person === name ? null : name
          void draw().catch(console.error)
        })
        return button
      }))
    }
    for (const one of people.children) one.setAttribute('aria-pressed', String((one as HTMLElement).title === person))
    for (const one of kinds.children) one.setAttribute('aria-pressed', String(one.textContent === kind))
  }

  const draw = async () => {
    if (!panel.open) return
    const turn = ++latest
    const settles = await policy.validPicks()
    if (turn !== latest) return
    const all = historyOf(doc, settles).reverse()
    filter.hidden = !all.length
    drawPeople([...new Set(all.map(({ author }) => author))].sort())
    const entries = all.filter((entry) => KINDS[kind]!(entry) && (person === null || entry.author === person))
    const shown = entries.slice(0, limit)
    const rows = shown.map(describeEdit)
    // Several in a row by one person: the name is said once.
    rows.forEach((row, i) => row.classList.toggle('goes-on', i > 0 && shown[i - 1]!.author === shown[i]!.author && shown[i - 1]!.online === shown[i]!.online && !shown[i]!.settled && !shown[i - 1]!.settled))
    if (!entries.length) rows.push(make('li', 'nothing', all.length ? 'No edit is like that.' : 'Nothing has been typed yet.'))
    if (entries.length > limit) {
      const more = make('button', '', `Show all ${entries.length} edits`)
      more.addEventListener('click', () => {
        limit = Infinity
        void draw()
      })
      const last = make('li', 'more')
      last.append(more)
      rows.push(last)
    }
    list.classList.toggle('whole', entries.length > 0 && entries.length <= limit)
    list.replaceChildren(...rows)
  }
  const soon = () => {
    clearTimeout(timer)
    if (panel.open) timer = setTimeout(() => void draw().catch(console.error), DELAY)
  }
  panel.addEventListener('toggle', () => void draw().catch(console.error))
  doc.on('update', soon)
}

export function describeEdit({ author, online, settled, formatted, typed, removed }: HistoryEntry): HTMLElement {
  const item = make('li', `edit ${inkOf(author)}${settled ? ' settled' : ''}`)
  item.append(faceOf(author))
  const heading = make('p', 'who')
  heading.append(make('strong', inkOf(author), author))
  if (settled) heading.append(typed.length ? ' settled a clash' : ' settled a clash by removing text')
  if (!online) heading.append(' ', make('span', 'offline', 'while offline'))
  item.append(heading)
  if (typed.length) item.append(line(settled ? 'Chose' : 'Typed', 'ins', typed.map((text) => ({ text }))))
  // The version the owner chose is replaced by the same text, which is not worth saying.
  const gone = settled ? removed.filter(({ text }) => text !== typed.join('')) : removed
  if (gone.length) item.append(line(settled ? 'Replaced' : 'Removed', 'del', gone))
  if (formatted) item.append(make('p', 'did look', 'Changed formatting'))
  return item
}

/** One line such as: Removed "six" (Asha), "seven" (Ravi). */
function line(label: string, tag: string, pieces: { text: string; author?: string }[]): HTMLElement {
  const paragraph = make('p', `did ${tag === 'ins' ? 'more' : 'less'}`)
  paragraph.append(make('b', '', label), ' ')
  pieces.forEach(({ text, author }, i) => {
    if (i) paragraph.append(' ')
    const words = shown(text)
    const part = make(tag, '', words)
    paragraph.append(part)
    if (words.length > LONGEST * 1.3) {
      part.textContent = `${words.slice(0, LONGEST).replace(/[\ud800-\udbff]$/, '')}…`
      const all = make('button', 'all-of-it', 'Show all')
      all.setAttribute('type', 'button')
      all.addEventListener('click', () => {
        part.textContent = words
        all.remove()
      })
      paragraph.append(' ', all)
    }
    if (author) paragraph.append(make('span', 'by', ` (${author})`))
  })
  return paragraph
}

/** Text for a list of changes. Pictures are named, and so is white space that would otherwise look like nothing. */
export function shown(text: string, keepSpace = false): string {
  if (keepSpace || /\S/.test(text)) return text.replaceAll(PICTURE, '(picture)')
  return text.includes('\n') ? '(new line)' : '(space)'
}
