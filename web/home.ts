// The opening page: a place to start writing, and the documents this device opened before. What the app can do is
// shown in the tour (web/tour.ts), not here.
import { MAIN, readPlace } from '../core/branches.ts'
import { element, make, show } from './dom.ts'
import { followPointer } from './motion.ts'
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
      recent.forget(one.place)
      drawRecent(recent)
      const left = element('recent-list').querySelectorAll('button')
      ;(left[Math.min(i, left.length - 1)] ?? element('name')).focus()
    })
    row.style.setProperty('--turn', `${i}`)
    return row
  }))
}

/** Titles were written by other people, so they are only ever set as plain text. */
function rowOf({ place, title }: RecentDocument, colour: string, remove: () => void): HTMLElement {
  const name = title || 'Untitled document'
  const row = make('li', colour)
  const link = make('a')
  link.setAttribute('href', `#${place}`)
  link.dataset.initial = [...name.replace(/[^\p{L}\p{N}]+/gu, '')][0]?.toUpperCase() ?? '?' // drawn large by the style sheet
  const about = make('span', 'about')
  about.append(make('span', 'name', name))
  if (readPlace(place)?.branch !== MAIN) about.append(make('span', 'where', 'on a branch'))
  link.append(about)
  const button = make('button', 'remove')
  button.setAttribute('type', 'button')
  button.setAttribute('aria-label', `Remove ${name} from this list`)
  button.addEventListener('click', remove)
  row.append(link, button)
  return row
}
