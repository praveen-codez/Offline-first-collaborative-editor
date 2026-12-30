// Pictures of pages: the words exactly where they are on the screen, as plain elements that may be moved about. The
// editor itself must never be moved like that, as it measures its lines.
import * as Y from 'yjs'
import { createDoc } from '../core/doc.ts'
import { make } from './dom.ts'
import { createEditor } from './editor.ts'
import { PresenceClient } from './presence.ts'

export interface Box { left: number; top: number; width: number; height: number }
/** Words side by side that look the same, or a block in place of a picture. Places are inside the page. */
export interface Row extends Box { text: string; font?: string; ink?: string; under?: string; line?: string }

const MOST = 260 // rows; more than any screen shows
const LONGEST = 200 // letters of one row

export const place = (element: HTMLElement, { left, top, width, height }: Box): void =>
  void Object.assign(element.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` })

/** What `root` shows inside `box`, which is a part of the screen. */
export function rowsOf(root: Element, box: Box): Row[] {
  const rows: Row[] = []
  const seen = (one: { top: number; bottom: number; width: number }) => one.width > 0 && one.bottom > box.top && one.top < box.top + box.height
  const add = (text: string, one: DOMRect, looks: CSSStyleDeclaration | null) => {
    if (rows.length >= MOST || !seen(one)) return
    const row: Row = { text: text.slice(0, LONGEST), left: one.left - box.left, top: one.top - box.top, width: one.width, height: one.height }
    if (looks) {
      row.font = looks.font
      row.ink = looks.color
      if (looks.textDecorationLine !== 'none') row.line = looks.textDecorationLine
      if (looks.backgroundColor !== 'rgba(0, 0, 0, 0)') row.under = looks.backgroundColor
    }
    rows.push(row)
  }
  for (const line of root.querySelectorAll<HTMLElement>('.cm-line[data-mark]')) {
    const looks = getComputedStyle(line, '::before')
    const { left, top } = line.getBoundingClientRect()
    const width = parseFloat(looks.width)
    // The mark stands at the right end of its place.
    const mark = line.dataset.mark!
    const from = left + parseFloat(looks.left) + Math.max(0, width - mark.length * parseFloat(looks.fontSize) * 0.45)
    add(mark, new DOMRect(from, top + parseFloat(getComputedStyle(line).paddingTop), width, parseFloat(looks.lineHeight) || 24), looks)
  }
  for (const block of root.querySelectorAll('img, .clash')) add('', block.getBoundingClientRect(), null)
  const range = document.createRange()
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) {
    const node = texts.currentNode as Text
    const holder = node.parentElement!
    if (!node.data.trim() || holder.closest('.clash, .cm-panels, .cm-gutters') || !seen(holder.getBoundingClientRect())) continue
    const looks = getComputedStyle(holder)
    let from = -1
    let to = 0
    let top = 0
    const end = () => {
      if (from < 0) return
      range.setStart(node, from)
      range.setEnd(node, to)
      add(node.data.slice(from, to), range.getClientRects()[0]!, looks)
      from = -1
    }
    for (const word of node.data.matchAll(/\S+/g)) {
      range.setStart(node, word.index)
      range.setEnd(node, word.index + word[0].length)
      const at = range.getClientRects()[0]
      if (!at) continue
      if (from >= 0 && Math.abs(at.top - top) > 2) end()
      if (from < 0) [from, top] = [word.index, at.top]
      to = word.index + word[0].length
    }
    end()
  }
  return rows
}

/** The same as `drawRow` in the script of index.html, which draws the picture before this file is there. */
export function drawRow(row: Row): HTMLElement {
  const drawn = make('span', row.font ? 'row' : 'row block', row.text)
  place(drawn, row)
  Object.assign(drawn.style, { font: row.font ?? '', lineHeight: `${row.height}px`, color: row.ink ?? '', background: row.under ?? '', textDecorationLine: row.line ?? '' })
  return drawn
}

/** What another text would look like as the page `editor`, which starts at `box`. Nobody sees it being measured. */
export function rowsOfOther(source: Uint8Array, editor: HTMLElement, box: Box): Row[] {
  const doc = createDoc()
  Y.applyUpdate(doc, source)
  const host = make('div', 'unseen-page')
  editor.append(host)
  const view = createEditor(host, doc, { onPick: null, presence: new PresenceClient(doc, '') })
  try {
    // It is read from its first line, wherever the page itself is scrolled to.
    const { left, top } = host.getBoundingClientRect()
    return rowsOf(view.contentDOM, { ...box, left, top })
  } finally {
    view.destroy()
    host.remove()
    doc.destroy()
  }
}
