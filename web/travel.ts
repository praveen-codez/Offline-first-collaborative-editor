// The way from one branch to another. Every branch is a page of its own, so the browser loads again on the way. The
// page that leaves draws the new sheet of paper in its place, and the page that comes starts with that same picture,
// so it looks like one movement. A new branch is a copy that peels off the page; any other one slides in.
import { make } from './dom.ts'
import { isStill } from './motion.ts'

const TRIP = 'trip' // in sessionStorage; the script at the top of index.html reads it too

export interface Trip {
  kind: 'copy' | 'there' | 'back' // to a new branch, to another one, or towards main
  name: string // of the branch it goes to
  ink: string // its class
}
interface Box { left: number; top: number; width: number; height: number }
interface Kept extends Trip { at: Box; wide: number; bar: number }

const bySide = (element: Element): Box => {
  const { left, top, width, bottom } = element.getBoundingClientRect()
  const from = Math.max(top, document.getElementById('top')!.getBoundingClientRect().bottom - 40)
  return { left, top: from, width, height: Math.max(0, Math.min(bottom, innerHeight + 40) - from) }
}
const place = (element: HTMLElement, { left, top, width, height }: Box) => Object.assign(element.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` })

/** A sheet of paper with the name of its branch on a ribbon. */
function sheetOf(at: Box, ribbon?: { name: string; ink: string }): HTMLElement {
  const sheet = make('div', `trip-sheet ${ribbon?.ink ?? ''}`)
  place(sheet, at)
  if (ribbon) sheet.append(make('span', 'ribbon', ribbon.name))
  return sheet
}

/** Bars where the words are now, so that a copy looks like the page it was made from. */
export function linesOf(editor: Element, at: Box): HTMLElement[] {
  const bars: HTMLElement[] = []
  const range = document.createRange()
  for (const line of editor.querySelectorAll('.cm-line')) {
    range.selectNodeContents(line)
    const rows = new Map<number, { left: number; right: number; height: number }>()
    for (const { left, right, top, height, width } of range.getClientRects()) {
      if (!width || top < at.top || top + height > at.top + at.height) continue
      const row = rows.get(Math.round(top / 6)) ?? { left, right, height }
      rows.set(Math.round(top / 6), { left: Math.min(left, row.left), right: Math.max(right, row.right), height: Math.max(height, row.height) })
    }
    for (const [step, { left, right, height }] of rows) {
      const bar = make('i')
      place(bar, { left: left - at.left, top: step * 6 - at.top + height * 0.3, width: right - left, height: height * 0.34 })
      bars.push(bar)
    }
    if (bars.length > 60) break
  }
  return bars
}

/** Plays the first half, and keeps what the next page needs for the second. */
export async function setOff(trip: Trip, editor: Element): Promise<void> {
  if (isStill()) return
  const at = bySide(editor)
  if (!at.width || !at.height) return
  const bar = Math.max(0, document.getElementById('top')!.getBoundingClientRect().bottom)
  const stage = make('div', 'trip')
  stage.setAttribute('aria-hidden', 'true')
  stage.style.setProperty('--from', `${bar}px`)
  const desk = make('div', 'trip-desk')
  const old = sheetOf(at)
  const next = sheetOf(at, trip)
  stage.append(desk, old, next)
  document.body.append(stage)
  const away = Math.max(at.left + at.width, innerWidth - at.left) + 80
  let last: Animation
  if (trip.kind === 'copy') {
    old.append(...linesOf(editor, at))
    next.append(...linesOf(editor, at))
    const timing = { duration: 1150, fill: 'both' as const }
    desk.animate([{ opacity: 0 }, { opacity: 0, offset: 0.12 }, { opacity: 1, offset: 0.3 }, { opacity: 1 }], timing)
    // The copy is lifted off the page like a carbon copy, held beside it for a moment, and takes its place.
    old.animate([{ opacity: 0 }, { opacity: 1, transform: 'none', offset: 0.14, easing: 'cubic-bezier(0.3, 0, 0.2, 1)' }, { transform: `translateX(${-at.width * 0.3}px) rotate(-2.5deg)`, offset: 0.5 }, { transform: `translateX(${-at.width * 0.33}px) rotate(-3deg)`, offset: 0.64, easing: 'cubic-bezier(0.6, 0, 0.8, 0.5)' }, { transform: `translateX(${-away}px) rotate(-9deg)` }], timing)
    last = next.animate([{ opacity: 0, transform: 'none' }, { opacity: 1, transform: 'none', offset: 0.14, easing: 'cubic-bezier(0.3, 0, 0.2, 1)' }, { transform: `translate(${at.width * 0.3}px, -34px) rotate(4deg) scale(1.02)`, offset: 0.5 }, { transform: `translate(${at.width * 0.32}px, -30px) rotate(3.4deg) scale(1.02)`, offset: 0.64, easing: 'cubic-bezier(0.4, 0, 0.1, 1)' }, { transform: 'none' }], timing)
    // The next page starts with a blank sheet, on which the text then appears.
    for (const bar of next.querySelectorAll('i')) bar.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 230, delay: 920, fill: 'both' })
    next.querySelector('.ribbon')!.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: 420, delay: 430, fill: 'both', easing: 'cubic-bezier(0.3, 1.5, 0.5, 1)' })
  } else {
    const side = trip.kind === 'back' ? -1 : 1
    const timing = { duration: 480, fill: 'both' as const, easing: 'cubic-bezier(0.5, 0, 0.15, 1)' }
    old.append(...linesOf(editor, at))
    desk.animate([{ opacity: 0 }, { opacity: 1, offset: 0.25 }, { opacity: 1 }], timing)
    old.animate([{ transform: 'none' }, { transform: `translateX(${-side * away}px) rotate(${-side * 7}deg)` }], timing)
    last = next.animate([{ transform: `translateX(${side * away}px) rotate(${side * 7}deg)` }, { transform: 'none' }], timing)
  }
  await last.finished.catch(() => {})
  try {
    sessionStorage.setItem(TRIP, JSON.stringify({ ...trip, at, wide: innerWidth, bar } satisfies Kept))
  } catch {
    // storage is blocked: the next page simply appears
  }
}

/** Takes over from the first half. Returns what to call once the editor is there, or null if nobody was on the way. */
export function arrive(): ((editor: Element) => void) | null {
  let kept: Kept | null = null
  try {
    kept = JSON.parse(sessionStorage.getItem(TRIP) ?? 'null') as Kept | null
    sessionStorage.removeItem(TRIP)
  } catch {
    // nothing was kept
  }
  const root = document.documentElement
  if (!kept || isStill() || kept.wide !== innerWidth) {
    root.classList.remove('arrives')
    return null
  }
  const { at, name, ink, bar } = kept
  const stage = make('div', 'trip comes')
  stage.setAttribute('aria-hidden', 'true')
  stage.style.setProperty('--from', `${bar}px`)
  const sheet = sheetOf(at, { name, ink })
  stage.append(make('div', 'trip-desk'), sheet)
  document.body.append(stage)
  root.classList.add('arrived') // the bar and the page do not come in once more
  root.classList.remove('arrives')
  return (editor) => {
    const ribbon = sheet.querySelector<HTMLElement>('.ribbon')!
    const from = ribbon.getBoundingClientRect()
    const now = bySide(editor)
    const timing = { duration: 460, fill: 'both' as const }
    stage.firstElementChild!.animate([{ opacity: 1 }, { opacity: 0 }], { ...timing, duration: 260 })
    // The name goes up to the button that says which branch this is.
    const button = document.getElementById('branches-open')!
    const to = button.getBoundingClientRect()
    stage.append(ribbon)
    ribbon.className = `ribbon ${ink}`
    place(ribbon, from)
    if (to.width) {
      ribbon.animate([{ transform: 'none', opacity: 1, easing: 'cubic-bezier(0.5, 0, 0.3, 1)' }, { transform: `translate(${to.left + to.width / 2 - from.left - from.width / 2}px, ${to.top + to.height / 2 - from.top - from.height / 2}px) scale(0.7)`, opacity: 0.2 }], { ...timing, duration: 620 })
      button.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.16)' }, { transform: 'none' }], { duration: 420, delay: 540, easing: 'ease-out' })
    } else ribbon.animate([{ opacity: 1 }, { opacity: 0 }], timing)
    const land = sheet.animate([{ opacity: 1 }, { transform: `translate(${now.left - at.left}px, ${now.top - at.top}px)`, opacity: 1, offset: 0.4 }, { transform: `translate(${now.left - at.left}px, ${now.top - at.top}px)`, opacity: 0 }], timing)
    void land.finished.catch(() => {}).then(() => setTimeout(() => stage.remove(), 700))
  }
}
