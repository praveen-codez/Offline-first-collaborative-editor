// The opening page: a blank page to start on, and the documents this device opened before. What the app can do is
// shown in the tour (web/tour.ts), not here.
import { MAIN, readPlace } from '../core/branches.ts'
import { element, make, show } from './dom.ts'
import { playHeadline } from './headline.ts'
import { followPointer, popAway, slideFrom } from './motion.ts'
import type { RecentDocument, RecentDocuments } from './recent.ts'

/** One story in two versions, which run down the strokes of the logo. */
const STORY = [
  ['At first', 'light,', 'six red', 'boats', 'slipped', 'out past', 'the bridge', 'singing,', 'and nobody', 'slept.'],
  ['By last', 'light,', 'ten small', 'boats', 'drifted', 'home past', 'the harbour', 'silent,', 'and nobody', 'spoke.'],
] as const
const LINE = 59 // height, in the drawing's own measure
const TIMES = 4 // enough to fill the stroke while the lines run

/** Somebody who followed a link only needs a name, so sees nothing else. */
export function openHome(recent: RecentDocuments, linked: boolean): void {
  drawStory()
  followPointer(element('welcome'))
  show('welcome')
  if (linked) element('welcome').dataset.kind = 'linked'
  else drawRecent(recent)
  if (element('welcome').dataset.kind === 'new') playHeadline(element('last-word'), element('headline'))
}
export const closeHome = (): void => show('welcome', false)

function drawStory(): void {
  document.querySelectorAll('#welcome .lines').forEach((holder, side) => {
    const lines = Array.from({ length: TIMES }, () => STORY[side]!).flat()
    holder.replaceChildren(...lines.map((words, i) => {
      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text')
      const y = (i - (TIMES - 2) * STORY[side]!.length) * LINE + 48
      // Along the left edge of its stroke: one leans to the right, the other to the left.
      text.setAttribute('x', `${side ? 423 - (y / 594) * 162 : 16 + (y / 594) * 243}`)
      text.setAttribute('y', `${y}`)
      text.textContent = words
      return text
    }))
  })
}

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
  about.dataset.initial = [...name.replace(/[^\p{L}\p{N}]+/gu, '')][0]?.toUpperCase() ?? '?' // drawn large by the style sheet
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
