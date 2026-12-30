// What merging does, as a picture: the lines of the branch slide into the page between the lines that were there.
import type { Change } from '../core/commits.ts'
import { make } from './dom.ts'
import { isStill } from './motion.ts'

const MOST = 13 // lines on the picture, if the window is high enough
const TOP = 4.6 // rem to the first line, below the ribbon
const STEP = 1.55 // rem between two lines
const LONG = 62 // letters in a full line

interface Line { wide: number; isNew: boolean }

/** The merged text as lines, or the part of it with the first new ones if it is long. */
function linesOf(changes: readonly Change[], most: number): Line[] {
  const lines: Line[] = [{ wide: 0, isNew: false }]
  for (const { kind, text } of changes) {
    if (kind === 'removed') continue
    for (const [i, part] of text.split('\n').entries()) {
      if (i) lines.push({ wide: 0, isNew: false })
      const line = lines.at(-1)!
      line.wide += part.length
      line.isNew ||= kind !== 'same' && part.trim().length > 0
    }
  }
  const full = lines.filter(({ wide }) => wide > 0)
  const first = Math.max(0, Math.min(full.findIndex(({ isNew }) => isNew) - 3, full.length - most))
  const shown = full.slice(first, first + most)
  while (shown.length < Math.min(5, most)) shown.push({ wide: LONG * (shown.length % 2 ? 0.8 : 0.55), isNew: false })
  return shown
}

/** Plays above everything else, and keeps nobody waiting: the merge is done already. */
export function weave(changes: readonly Change[], from: { name: string; ink: string }, into: { name: string; ink: string }): void {
  if (isStill()) return
  const stage = make('div', 'weave')
  stage.setAttribute('aria-hidden', 'true')
  stage.popover = 'manual' // above the window, too
  const page = make('div', `weave-page ${into.ink}`)
  const branch = make('div', `weave-page ${from.ink}`)
  page.append(make('span', 'ribbon', into.name))
  branch.append(make('span', 'ribbon', from.name))
  stage.append(branch, page)
  document.body.append(stage)
  stage.showPopover()

  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
  const lines = linesOf(changes, Math.max(3, Math.min(MOST, Math.floor((page.offsetHeight / rem - TOP - 0.8) / STEP))))
  const GO = 520 // ms until the lines start
  const news = lines.filter(({ isNew }) => isNew).length
  const each = Math.min(90, 520 / Math.max(news, 1))
  const near = Math.min(innerWidth * 0.26, 17 * rem)
  let old = 0
  let turn = 0
  lines.forEach(({ wide, isNew }, i) => {
    const add = (to: HTMLElement, look: string) => {
      const bar = make('i', look)
      bar.style.top = `${TOP + i * STEP}rem`
      bar.style.width = `${Math.min(100, Math.max(12, (wide / LONG) * 100)) * 0.8}%`
      to.append(bar)
      return bar
    }
    if (isNew) {
      const delay = GO + turn++ * each
      add(branch, `new ${from.ink}`).animate([{ opacity: 1 }, { opacity: 0 }], { duration: 60, delay, fill: 'forwards' })
      add(page, `new ${from.ink}`).animate(
        [{ transform: `translateX(${-2 * near}px) rotate(0deg)`, opacity: 0 }, { transform: `translateX(${-2 * near}px)`, opacity: 1, offset: 0.01 }, { transform: `translate(${-near}px, ${-34 - i * 3}px) rotate(-5deg) scale(1.08)`, offset: 0.5 }, { transform: 'none', opacity: 1 }],
        { duration: 560, delay, fill: 'both', easing: 'cubic-bezier(0.45, 0, 0.2, 1)' },
      )
    } else {
      add(branch, '')
      // Where it stood before there were new lines above it
      const up = (i - old) * STEP
      add(page, '').animate([{ transform: `translateY(${-up}rem)` }, { transform: 'none' }], { duration: 380, delay: GO - 60, fill: 'both', easing: 'cubic-bezier(0.3, 1.4, 0.5, 1)' })
      old++
    }
  })

  const DONE = GO + Math.max(news, 1) * each + 480
  const END = DONE + 900
  const deal = (sheet: HTMLElement, side: number) => sheet.animate([{ transform: `translateX(${side * innerWidth * 0.7}px) rotate(${side * 14}deg)` }, { transform: `translateX(${side * near}px) rotate(${side * 1.6}deg)` }], { duration: GO - 60, fill: 'both', easing: 'cubic-bezier(0.2, 0.9, 0.2, 1.05)' })
  deal(branch, -1)
  deal(page, 1)
  // The empty branch slips under the page, and both lie in the middle as one.
  branch.animate([{ transform: `translateX(${-near}px) rotate(-1.6deg)` }, { transform: 'translate(10px, 12px) rotate(2deg)' }], { duration: 420, delay: DONE, fill: 'forwards', easing: 'cubic-bezier(0.5, 0, 0.2, 1)' })
  page.animate([{ transform: `translateX(${near}px) rotate(1.6deg)` }, { transform: 'none' }], { duration: 420, delay: DONE, fill: 'forwards', easing: 'cubic-bezier(0.5, 0, 0.2, 1)' })
  const seal = make('b', 'seal')
  page.append(seal)
  seal.animate([{ transform: 'scale(2.6) rotate(-30deg)', opacity: 0 }, { transform: 'scale(0.9) rotate(-9deg)', opacity: 1, offset: 0.7 }, { transform: 'scale(1) rotate(-10deg)', opacity: 1 }], { duration: 300, delay: DONE + 330, fill: 'both', easing: 'ease-in' })
  const fade = stage.animate([{ opacity: 0 }, { opacity: 1, offset: 0.08 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }], { duration: END, fill: 'both' })
  void fade.finished.catch(() => {}).then(() => stage.remove())
}
