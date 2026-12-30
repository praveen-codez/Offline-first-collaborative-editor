// The line that ties the Merge window to its branch, which lies further to the right, as on the map.
import { make } from './dom.ts'
import { isStill } from './motion.ts'

const COMES = 640 // ms

/** Draws it below the window that opens next. What it returns pulls it back in. */
export function tieTo(window: HTMLElement, ink: string, grows: boolean): () => void {
  const [left, top, width] = ['--left', '--top', '--width'].map((name) => parseFloat(window.style.getPropertyValue(name))) as [number, number, number]
  const from = left + width
  if (innerWidth - from < 48) return () => {} // no room for it on a phone
  const stage = make('div', `merge-line ${ink}`)
  stage.setAttribute('aria-hidden', 'true')
  stage.popover = 'manual' // above the page, and below the window, as that opens later
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  const [high, low] = [top + innerHeight * 0.22, innerHeight * 0.78]
  path.setAttribute('d', `M${innerWidth + 20} ${low}C${(from + innerWidth) / 2} ${low} ${(from + innerWidth) / 2} ${high} ${from - 20} ${high}`)
  path.setAttribute('pathLength', '1')
  svg.append(path)
  stage.append(svg)
  document.body.append(stage)
  stage.showPopover()
  if (!isStill()) path.animate([{ strokeDashoffset: '1' }, { strokeDashoffset: '0' }], { duration: grows ? COMES : 420, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' })
  return () => {
    if (isStill()) return stage.remove()
    const pulled = path.animate([{ strokeDashoffset: '0' }, { strokeDashoffset: '-1' }], { duration: 380, easing: 'cubic-bezier(0.5, 0, 0.8, 0.5)', fill: 'forwards' })
    void pulled.finished.catch(() => {}).then(() => stage.remove())
  }
}

/** The window comes in along that line. Straight, as it can hold an editor. */
export function bringIn(window: HTMLElement): void {
  if (isStill()) return
  const { left, width } = window.getBoundingClientRect()
  const timing = { duration: COMES, fill: 'backwards' as const }
  window.animate([{ translate: `${Math.max(innerWidth - left, width) + 30}px 0` }, { translate: '0 0' }], { ...timing, easing: 'cubic-bezier(0.2, 0.75, 0.2, 1)' })
  window.animate([{ transform: `translateY(${innerHeight * 0.3}px)` }, { transform: 'none' }], { ...timing, easing: 'cubic-bezier(0.45, 0.05, 0.2, 1)' })
}
