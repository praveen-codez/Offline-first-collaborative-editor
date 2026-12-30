// Marks on the scrollbar of a long text: where the others are, each in their ink, and where versions wait for a choice.
// Only a picture of what the text shows already, and a quicker way there.
import { EditorView } from '@codemirror/view'
import type * as Y from 'yjs'
import { drawPresence } from '../core/presence.ts'
import { openClashes } from './clash-box.ts'
import { inkOf, make } from './dom.ts'
import type { PresenceClient } from './presence.ts'

const EVERY = 120 // ms

/** `desk` scrolls the page of `view`, and `holder` lies beside it. The function it returns says that something moved. */
export function overview(view: EditorView, doc: Y.Doc, presence: PresenceClient, desk: HTMLElement, holder: HTMLElement): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let shown = ''
  const draw = () => {
    timer = undefined
    const { clientHeight, scrollHeight } = desk
    const above = view.contentDOM.getBoundingClientRect().top - desk.getBoundingClientRect().top + desk.scrollTop
    const placeOf = (at: number) => ((above + view.lineBlockAt(Math.min(at, view.state.doc.length)).top) / scrollHeight) * clientHeight
    const marks = scrollHeight <= clientHeight + 1 ? [] : [
      ...openClashes(view.state).map((at) => ({ at, look: 'open-clash', name: 'Different versions' })),
      ...[...presence.others.values()].flatMap((person) => {
        const { head } = drawPresence(doc, person)
        return head === null ? [] : [{ at: head, look: inkOf(person.name), name: person.name }]
      }),
    ].map((mark) => ({ ...mark, top: Math.round(placeOf(mark.at)) }))
    const now = JSON.stringify(marks)
    if (now === shown) return
    shown = now
    // The same number of marks keeps its elements, so that they slide instead of jumping.
    while (holder.childElementCount > marks.length) holder.lastElementChild!.remove()
    while (holder.childElementCount < marks.length) holder.append(make('button'))
    marks.forEach(({ at, look, name, top }, i) => {
      const mark = holder.children[i] as HTMLButtonElement
      mark.type = 'button'
      mark.tabIndex = -1
      mark.className = look
      mark.title = name
      mark.style.top = `${top}px`
      mark.onclick = () => view.dispatch({ effects: EditorView.scrollIntoView(Math.min(at, view.state.doc.length), { y: 'center' }) })
    })
  }
  const soon = () => void (timer ??= setTimeout(draw, EVERY))
  presence.watch(soon)
  doc.on('update', soon)
  new ResizeObserver(soon).observe(desk)
  new ResizeObserver(soon).observe(view.dom)
  return soon
}
