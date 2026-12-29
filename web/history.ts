// The history view: every edit, newest first, including text that was deleted or not picked.
import type * as Y from 'yjs'
import { PICTURE } from '../core/format.ts'
import { historyOf, type HistoryEntry } from '../core/history.ts'
import type { OwnerPolicy } from '../core/policy.ts'
import { inkOf, make } from './dom.ts'

const DELAY = 400
const AT_FIRST = 50 // entries

/** Fills `list` whenever `panel` is open. */
export function showHistory(panel: HTMLDetailsElement, list: HTMLElement, doc: Y.Doc, policy: OwnerPolicy): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let limit = AT_FIRST
  let latest = 0
  const draw = async () => {
    if (!panel.open) return
    const turn = ++latest
    const settles = await policy.validPicks()
    if (turn !== latest) return
    const entries = historyOf(doc, settles).reverse()
    const rows = entries.slice(0, limit).map(describeEdit)
    if (!entries.length) rows.push(make('li', '', 'Nothing has been typed yet.'))
    if (entries.length > limit) {
      const more = make('button', '', `Show all ${entries.length} edits`)
      more.addEventListener('click', () => {
        limit = Infinity
        void draw()
      })
      const last = make('li')
      last.append(more)
      rows.push(last)
    }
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
  const item = make('li', settled ? 'edit settled' : 'edit')
  const heading = make('p', 'who')
  heading.append(make('strong', inkOf(author), author))
  if (settled) heading.append(typed.length ? ' settled a clash' : ' settled a clash by removing text')
  if (!online) heading.append(' ', make('span', 'offline', 'while offline'))
  item.append(heading)
  if (typed.length) item.append(line(settled ? 'Chose' : 'Typed', 'ins', typed.map((text) => ({ text }))))
  // The version the owner chose is replaced by the same text, which is not worth saying.
  const gone = settled ? removed.filter(({ text }) => text !== typed.join('')) : removed
  if (gone.length) item.append(line(settled ? 'Replaced' : 'Removed', 'del', gone))
  if (formatted) item.append(make('p', '', 'Changed formatting'))
  return item
}

/** One line such as: Removed "six" (Asha), "seven" (Ravi). */
function line(label: string, tag: string, pieces: { text: string; author?: string }[]): HTMLElement {
  const paragraph = make('p', '', `${label} `)
  pieces.forEach(({ text, author }, i) => {
    if (i) paragraph.append(', ')
    paragraph.append(make(tag, '', shown(text)))
    if (author) paragraph.append(make('span', 'by', ` (${author})`))
  })
  return paragraph
}

/** Text for a list of changes. Pictures are named, and so is white space that would otherwise look like nothing. */
export function shown(text: string, keepSpace = false): string {
  if (keepSpace || /\S/.test(text)) return text.replaceAll(PICTURE, '(picture)')
  return text.includes('\n') ? '(new line)' : '(space)'
}
