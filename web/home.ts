// The opening page: a blank page to start on, and the documents this device opened before. What the app can do is
// shown in the tour (web/tour.ts), not here.
import { MAIN, readPlace } from '../core/branches.ts'
import { element, make, show } from './dom.ts'
import type { RecentDocument, RecentDocuments } from './recent.ts'

/** Somebody who followed a link only needs a name, so sees nothing else. */
export function openHome(recent: RecentDocuments, linked: boolean): void {
  show('welcome')
  if (linked) element('welcome').dataset.kind = 'linked'
  else drawRecent(recent)
}
export const closeHome = (): void => show('welcome', false)

const INKS = [6, 5, 3, 2, 0, 4] // the liveliest, so that neighbours differ

function drawRecent(recent: RecentDocuments): void {
  const { all } = recent
  element('welcome').dataset.kind = all.length ? 'returning' : 'new'
  show('recent', all.length > 0)
  element('recent-list').replaceChildren(...all.map((one, i) => {
    const row = rowOf(one, `ink-${INKS[i % INKS.length]}`, () => {
      recent.forget(one.place)
      drawRecent(recent)
      const left = element('recent-list').querySelectorAll('button')
      ;(left[Math.min(i, left.length - 1)] ?? element('name')).focus()
    })
    row.style.setProperty('--turn', `${i}`)
    return row
  }))
}

/** A small page with the first words on it, and the title below. Other people wrote them, so they only go in as plain text. */
function rowOf({ place, title, words = '' }: RecentDocument, colour: string, remove: () => void): HTMLElement {
  const name = title || 'Untitled document'
  const row = make('li', colour)
  const link = make('a')
  link.setAttribute('href', `#${place}`)
  const page = make('span', 'small-page')
  page.setAttribute('aria-hidden', 'true') // the same words again, too small to read
  page.append(make('b', '', title), make('span', '', words))
  const about = make('span', 'about')
  about.append(make('span', 'name', name))
  if (readPlace(place)?.branch !== MAIN) about.append(make('span', 'where', 'on a branch'))
  link.append(page, about)
  const button = make('button', 'remove')
  button.setAttribute('type', 'button')
  button.setAttribute('aria-label', `Remove ${name} from this list`)
  button.addEventListener('click', remove)
  row.append(link, button)
  return row
}
