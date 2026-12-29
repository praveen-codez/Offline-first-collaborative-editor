// The tour: a window with the page demo.html in it. That page has editors of its own, so it stays apart from the open
// document, and it is only there while the window is open.
import { element } from './dom.ts'

export const CLOSE = 'close-tour' // the page inside sends it when somebody presses Escape there

export function tourWindow(): void {
  const tour = element<HTMLDialogElement>('tour')
  const holder = element('tour-page')
  const open = (event: MouseEvent) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return // they want the link in a tab or window of its own
    event.preventDefault()
    const page = document.createElement('iframe')
    page.src = '/demo'
    page.title = 'Tour'
    holder.replaceChildren(page)
    tour.showModal()
  }
  for (const link of document.querySelectorAll<HTMLElement>('.tour-open')) link.addEventListener('click', open)
  element('tour-close').addEventListener('click', () => tour.close())
  tour.addEventListener('close', () => holder.replaceChildren())
  addEventListener('message', ({ origin, data }) => origin === location.origin && data === CLOSE && tour.close())
}
