// The way from one branch to another, seen from above: the page gets smaller until the line between the two branches
// can be seen, and then the other page comes closer. A new branch is a copy that is carried along that line.
// Every branch is a page of its own, so the browser loads again on the way. The picture that the first half ends with
// is kept, the script at the start of the body in index.html draws it again at once, and `arrive` ends it.
import { make } from './dom.ts'
import { isStill } from './motion.ts'
import { drawRow, place, rowsOf, rowsOfOther, type Box, type Row } from './paper.ts'

const TRIP = 'trip' // in sessionStorage; index.html reads it too
const STEPS = 48 // places worked out along the way
const SMALLEST = 0.46

export interface Stop { name: string; ink: string }
export interface Trip {
  kind: 'copy' | 'there' | 'back' | 'carry' // to a new branch, away from main, towards it, or that way to merge this one
  from: Stop
  to: Stop
  /** The text of the other branch, if it can be had. It is drawn when it comes, and nothing waits for it. */
  text: Promise<Uint8Array | null>
}
interface Sheet { at: Box; rows: Row[]; stop: Stop; look: string }
interface Kept { wide: number; high: number; scroll: number; sheets: Sheet[] }

/** The part of the page that is on the screen. */
export function pageOnScreen(editor: Element): Box {
  const { left, top, width, bottom } = editor.getBoundingClientRect()
  const from = Math.max(top, (document.getElementById('top')?.getBoundingClientRect().bottom ?? 0) - 40)
  return { left, top: from, width, height: Math.max(0, Math.min(bottom, innerHeight + 40) - from) }
}
/** Where a sheet lies on the page: a little to the side, so that both can be seen. The Merge window is this sheet. */
export function onThePage(page: Box): Box {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
  const width = Math.min(page.width, innerWidth - 1.5 * rem)
  const top = Math.min(Math.max(page.top, 0) + 2.2 * rem, innerHeight * 0.3)
  return { left: Math.min(page.left + 1.8 * rem, innerWidth - width - 0.75 * rem), top, width, height: innerHeight - top - rem }
}

export function drawSheet({ at, rows, stop, look }: Sheet): HTMLElement {
  const sheet = make('div', `trip-sheet ${stop.ink} ${look}`)
  place(sheet, at)
  const words = make('div', 'words')
  words.append(...rows.map(drawRow))
  sheet.append(words, make('span', 'ribbon', stop.name))
  return sheet
}
/** The desk scrolls on a computer, and the whole page on a phone. */
const scroller = (): Element => {
  const desk = document.querySelector('.desk')!
  return desk.scrollHeight > desk.clientHeight + 1 && getComputedStyle(desk).overflowY === 'auto' ? desk : document.scrollingElement!
}

const soft = (t: number, from = 0, to = 1): number => {
  const x = Math.min(1, Math.max(0, (t - from) / (to - from)))
  return x * x * x * (x * (6 * x - 15) + 10)
}
const steps = (at: (t: number) => Keyframe): Keyframe[] => Array.from({ length: STEPS + 1 }, (_, i) => at(i / STEPS))

/** Plays the first half, and keeps what the next page needs for the second. */
export async function setOff({ kind, from, to, text }: Trip, editor: HTMLElement): Promise<void> {
  if (isStill()) return
  const at = pageOnScreen(editor)
  if (!at.width || !at.height) return
  const side = kind === 'copy' || kind === 'there' ? 1 : -1
  const [across, down] = [side * (at.left + at.width + 120), side * at.height * 0.3]
  const rows = rowsOf(editor, at)
  const old: Sheet = { at, rows, stop: from, look: '' }
  // The next page starts at its top, unless it is the same text.
  const top = editor.getBoundingClientRect().top + scroller().scrollTop
  const next: Sheet = { at: kind === 'copy' ? at : { ...at, top }, rows: kind === 'copy' ? rows : [], stop: to, look: 'target' }

  const stage = make('div', 'trip')
  stage.setAttribute('aria-hidden', 'true')
  const world = make('div', 'world')
  const [here, there] = [drawSheet(old), drawSheet(next)]
  Object.assign(there.style, { left: `${at.left + across}px`, top: `${next.at.top + down}px` })
  // The line runs between the facing edges of the two pages, in the colour of the branch.
  const [start, end] = side > 0 ? [at.left + at.width, at.left + across] : [at.left, at.left + across + at.width]
  const [high, low] = [at.top + at.height * 0.42, at.top + at.height * 0.42 + down]
  const bend = (end - start) * 0.55
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  line.setAttribute('class', `trip-line ${side > 0 ? to.ink : from.ink}`)
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', `M${start} ${high}C${start + bend} ${high} ${end - bend} ${low} ${end} ${low}`)
  path.setAttribute('pathLength', '1')
  line.append(path)
  world.append(line, here, there)
  stage.append(make('div', 'trip-desk'), world)
  document.body.append(stage)

  const duration = kind === 'copy' || kind === 'carry' ? 1450 : 1050
  const timing = { duration, fill: 'both' as const }
  // The camera: it looks at the middle of this page first, at that of the other one last, and from far away between.
  const middle = { x: at.left + at.width / 2, y: at.top + at.height / 2 }
  const far = Math.min(SMALLEST, (innerWidth * 0.92) / (Math.abs(across) + at.width), (innerHeight * 0.9) / (Math.abs(down) + at.height))
  world.style.transformOrigin = `${middle.x}px ${middle.y}px`
  world.animate(steps((t) => {
    const away = soft(t, 0, 0.45) * (1 - soft(t, 0.55, 1))
    const zoom = Math.exp(Math.log(far) * away) // so that it feels equally fast at every size
    const way = soft(t, 0.14, 0.86)
    const x = (innerWidth / 2 - middle.x) * away - zoom * across * way
    const y = (innerHeight / 2 - middle.y) * away - zoom * down * way
    return { transform: `translate(${x}px, ${y}px) scale(${zoom})` }
  }), timing)
  stage.firstElementChild!.animate([{ opacity: 0 }, { opacity: 1, offset: 0.16 }, { opacity: 1 }], timing)
  here.querySelector('.ribbon')!.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(0)', offset: 0.08 }, { transform: 'scaleX(1)', offset: 0.26 }, { transform: 'scaleX(1)' }], timing)
  line.animate([{ opacity: 1 }, { opacity: 1, offset: 0.84 }, { opacity: 0 }], timing)
  const sheets = [next]
  if (kind === 'copy' || kind === 'carry') {
    // One sheet travels: the copy to its place, or this branch onto the page it goes into.
    const travels = kind === 'copy' ? there : drawSheet({ ...old, look: 'carried' })
    if (kind === 'carry') {
      world.append(travels)
      const lies = { ...onThePage({ ...next.at, height: at.height }), height: at.height }
      Object.assign(travels.style, { left: `${lies.left + across}px`, top: `${lies.top + down}px`, width: `${lies.width}px`, height: `${lies.height}px` })
      sheets.push({ at: lies, rows, stop: from, look: 'carried' })
    }
    const back = { x: at.left - parseFloat(travels.style.left), y: at.top - parseFloat(travels.style.top) }
    const go = (t: number) => soft(t, 0.16, 0.8)
    travels.animate(steps((t) => {
      const [left, up] = [1 - go(t), Math.sin(Math.PI * go(t))]
      return { transform: `translate(${back.x * left}px, ${back.y * left - at.height * 0.09 * up}px) rotate(${side * 2.4 * up}deg)` }
    }), timing)
    const length = Math.abs(end - start)
    if (kind === 'carry') travels.querySelector('.ribbon')!.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(0)', offset: 0.08 }, { transform: 'scaleX(1)', offset: 0.26 }, { transform: 'scaleX(1)' }], timing)
    if (kind === 'copy') {
      path.animate(steps((t) => ({ strokeDashoffset: `${1 - Math.min(1, Math.max(0, (Math.abs(across) * go(t) - at.width * 0.98) / length))}` })), timing)
      travels.querySelector('.ribbon')!.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(0)', offset: 0.46 }, { transform: 'scaleX(1.06)', offset: 0.68 }, { transform: 'scaleX(1)', offset: 0.76 }, { transform: 'scaleX(1)' }], timing)
    }
  }
  if (kind !== 'copy') {
    void text.then((source) => {
      if (!source || !stage.isConnected) return
      next.rows = rowsOfOther(source, editor, next.at)
      const words = there.querySelector('.words')!
      words.append(...next.rows.map(drawRow))
      words.animate([{ opacity: 0 }, { opacity: 1 }], 160)
    }).catch(console.error)
  }
  await Promise.allSettled(world.getAnimations().map((one) => one.finished))
  try {
    sessionStorage.setItem(TRIP, JSON.stringify({ wide: innerWidth, high: innerHeight, scroll: kind === 'copy' ? scroller().scrollTop : 0, sheets } satisfies Kept))
  } catch {
    // storage is blocked or full: the next page simply appears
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
  const stage = document.querySelector<HTMLElement>('.trip')
  if (!stage || !kept || isStill()) {
    stage?.remove()
    return null
  }
  const { scroll } = kept
  document.documentElement.classList.add('arrived') // the bar and the page do not come in once more
  return (editor) => {
    if (!stage.isConnected) return // it took so long that the picture was taken away
    if (scroll) scroller().scrollTop = scroll
    const sheet = stage.querySelector<HTMLElement>('.target')!
    const [was, now] = [sheet.getBoundingClientRect(), pageOnScreen(editor)]
    stage.querySelector('.trip-desk')!.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 380, fill: 'both', easing: 'ease-in-out' })
    // The name goes up to the button that says which branch this is.
    const ribbon = sheet.querySelector<HTMLElement>('.ribbon')!
    const from = ribbon.getBoundingClientRect()
    const button = document.getElementById('branches-open')!
    const to = button.getBoundingClientRect()
    ribbon.className = `ribbon ${sheet.className.match(/ink-\w+/)?.[0] ?? ''}`
    place(ribbon, from)
    stage.append(ribbon)
    ribbon.animate([{ transform: 'none', opacity: 1, easing: 'cubic-bezier(0.5, 0, 0.3, 1)' }, { transform: `translate(${to.left + to.width / 2 - from.left - from.width / 2}px, ${to.top + to.height / 2 - from.top - from.height / 2}px) scale(0.7)`, opacity: 0.2 }], { duration: 620, fill: 'both' })
    button.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.16)' }, { transform: 'none' }], { duration: 420, delay: 540, easing: 'ease-out' })
    const shift = `translate(${now.left - was.left}px, ${(scroll ? 0 : now.top - was.top)}px)`
    sheet.animate([{ opacity: 1 }, { transform: shift, opacity: 1, offset: 0.45 }, { transform: shift, opacity: 0 }], { duration: 480, fill: 'both' })
    // A sheet that is to be merged stays until the Merge window takes its place.
    setTimeout(() => (stage.querySelector('.carried') ? sheet.remove() : stage.remove()), 700)
  }
}

/** The sheet that was carried here to be merged, if there is one. What it returns takes it away. */
export function carriedSheet(): (() => void) | null {
  const sheet = document.querySelector<HTMLElement>('.trip > .carried')
  if (!sheet) return null
  return () => {
    const stage = sheet.parentElement
    void sheet.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: 'forwards' }).finished.catch(() => {}).then(() => {
      sheet.remove()
      if (!stage?.querySelector('.target')) stage?.remove()
    })
  }
}
