// The opening page: a blank page to start on, and the documents this device opened before. What the app can do is
// shown in the tour (web/tour.ts), not here.
import { MAIN, readPlace } from '../core/branches.ts'
import { element, initialOf, inkOf, make, show } from './dom.ts'
import { playHeadline } from './headline.ts'
import { followPointer, isStill, popAway, slideFrom } from './motion.ts'
import type { RecentDocument, RecentDocuments } from './recent.ts'

/** Somebody who followed a link only needs a name, so sees nothing else. */
export function openHome(recent: RecentDocuments, linked: boolean): void {
  followPointer(element('welcome'))
  signName()
  element('name').addEventListener('input', signName)
  show('welcome')
  if (linked) element('welcome').dataset.kind = 'linked'
  else drawRecent(recent)
  if (element('welcome').dataset.kind === 'new') playHeadline(element('last-word'), element('headline'))
}
const TABS = 10 // one for each ink, on the side of the page
/** The name is written in the ink that everything of this person will have, and the tab of that ink comes out. */
export function signName(): void {
  const name = element<HTMLInputElement>('name').value.trim()
  const face = element('name-face')
  const [ink, initial] = name ? [inkOf(name), initialOf(name)] : ['', '']
  element('name-fields').className = `fields ${ink}`
  if (face.dataset.initial !== initial) {
    face.dataset.initial = initial
    if (!isStill()) face.animate([{ transform: 'scale(0.6) rotate(-14deg)' }, { transform: 'scale(1.14) rotate(4deg)' }, { transform: 'none' }], { duration: 320, easing: 'ease-out' })
  }
  const tabs = element('ink-tabs')
  if (!tabs.childElementCount) tabs.append(...Array.from({ length: TABS }, (_, i) => {
    const tab = make('i', `ink-${i}`)
    tab.style.setProperty('--turn', `${i}`)
    return tab
  }))
  for (const tab of tabs.children as HTMLCollectionOf<HTMLElement>) {
    const isYours = tab.classList.contains(ink || 'none')
    tab.classList.toggle('yours', isYours)
    tab.dataset.initial = isYours ? initial : ''
  }
}

export const closeHome = (): void => show('welcome', false)

const INKS = [6, 5, 3, 2, 0, 4] // the liveliest, so that neighbours differ

function drawRecent(recent: RecentDocuments): void {
  const { all } = recent
  element('welcome').dataset.kind = all.length ? 'returning' : 'new'
  show('recent', all.length > 0)
  element('recent-list').replaceChildren(...all.map((one, i) => {
    const row = rowOf(one, i ? `ink-${INKS[(i - 1) % INKS.length]}` : 'latest', () => {
      const others = [...element('recent-list').children].filter((other) => other !== row) as HTMLElement[]
      const at = [...element('recent-list').children].indexOf(row)
      recent.forget(one.place)
      popAway(row)
      // The others keep their colours and slide into the gap. The first one is always the large folder.
      slideFrom(others, () => {
        row.remove()
        if (others[0]) others[0].className = 'latest'
        else drawRecent(recent)
      })
      ;(others[Math.min(at, others.length - 1)]?.querySelector('button') ?? element('name')).focus({ preventScroll: true })
    })
    row.style.setProperty('--turn', `${i}`)
    return row
  }))
}

/**
 * A folder with the document in it: its first words are on the page that looks out, and its title is on the cover.
 * Other people wrote them, so they only go in as plain text.
 */
function rowOf({ place, title, words = '' }: RecentDocument, colour: string, remove: () => void): HTMLElement {
  const name = title || 'Untitled document'
  const row = make('li', colour)
  const link = make('a')
  link.setAttribute('href', `#${place}`)
  const page = make('span', 'small-page')
  page.setAttribute('aria-hidden', 'true') // the same words again, too small to read
  page.append(make('b', '', title), make('span', '', words))
  const about = make('span', 'about')
  about.dataset.initial = initialOf(name.replace(/[^\p{L}\p{N}]+/gu, '')) // drawn large by the style sheet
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
