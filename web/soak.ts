// What a merge does, on the page itself: the sheet of the branch settles on the page, and each new line leaves it for
// its place in the text, where its ink dries. The merge is done before this starts, so nobody waits for it.
import { StateEffect, StateField, type Range } from '@codemirror/state'
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view'
import type { Change } from '../core/commits.ts'
import { make } from './dom.ts'
import { isStill } from './motion.ts'
import { drawRow, place, rowsOf, type Row } from './paper.ts'
import { drawSheet, pageOnScreen, type Stop } from './travel.ts'

const FLIGHT = 640 // ms
const SPREAD = 360 // ms between the first and the last one to leave
const DRY = 2600 // ms until the ink is dry, as in styles/branches.css
const MOST = 60 // pieces that fly; the rest is simply there

const setWet = StateEffect.define<DecorationSet>()
const wet = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setWet)) return effect.value
    return value.map(tr.changes)
  },
  provide: (f) => EditorView.decorations.from(f),
})

interface Piece { row: Row; from: number; ink: string }

/**
 * Call it while the window still shows `changes`, drawn in `list`, one element for each. What it returns plays the rest,
 * once the window is closed and the text has changed, and says how many ms that takes.
 */
export function soak(view: EditorView, window: HTMLElement, list: HTMLElement, changes: readonly Change[], from: Stop, inkOf: (name: string) => string): () => number {
  if (isStill()) return () => 0
  const { left, top, width, height } = window.getBoundingClientRect()
  const at = { left, top, width, height }
  const pieces: Piece[] = []
  const wetParts: { from: number; to: number; ink: string }[] = []
  let length = 0
  changes.forEach(({ kind, text, author }, i) => {
    if (kind === 'removed') return
    const start = length
    length += text.length
    if (kind !== 'added' || !text.trim()) return
    wetParts.push({ from: start, to: length, ink: inkOf(author) })
    const words = list.children[i]?.querySelector('ins')
    if (!words) return
    let looked = 0
    for (const row of rowsOf(words, at)) {
      const inside = text.indexOf(row.text, looked)
      if (inside < 0) continue
      looked = inside + row.text.length
      pieces.push({ row, from: start + inside, ink: inkOf(author) })
    }
  })
  const flying = new Set(pieces.map(({ row }) => `${row.left} ${row.top}`))
  const rest = rowsOf(list, at).filter((row) => !flying.has(`${row.left} ${row.top}`))

  return () => {
    const stage = make('div', 'soak')
    stage.setAttribute('aria-hidden', 'true')
    const sheet = drawSheet({ at, rows: rest, stop: from, look: '' })
    const fliers = pieces.slice(0, MOST).map((piece) => {
      const drawn = drawRow(piece.row)
      drawn.classList.add('flier', piece.ink)
      drawn.style.left = `${at.left + piece.row.left}px`
      drawn.style.top = `${at.top + piece.row.top}px`
      return { ...piece, drawn }
    })
    stage.append(sheet, ...fliers.map(({ drawn }) => drawn))
    document.body.append(stage)

    const marks: Range<Decoration>[] = wetParts.filter(({ to }) => to <= view.state.doc.length).map(({ from, to, ink }) => Decoration.mark({ class: `wet ${ink}` }).range(from, to))
    view.dispatch({ effects: [
      view.state.field(wet, false) ? setWet.of(Decoration.set(marks, true)) : StateEffect.appendConfig.of(wet.init(() => Decoration.set(marks, true))),
      ...(wetParts[0] ? [EditorView.scrollIntoView(Math.min(wetParts[0].from, view.state.doc.length), { y: 'nearest', yMargin: 120 })] : []),
    ] })
    // Taken off again, or it would start over whenever the words are scrolled back into view.
    setTimeout(() => view.dom.isConnected && view.dispatch({ effects: setWet.of(Decoration.none) }), DRY)
    setTimeout(() => stage.remove(), FLIGHT + SPREAD + 500)

    // The sheet slides onto the page, edge on edge, and is one with it.
    const page = pageOnScreen(view.dom)
    sheet.animate([
      { transform: 'none', opacity: 1, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' },
      { transform: `translate(${page.left - at.left}px, ${Math.min(0, page.top - at.top)}px)`, opacity: 1, offset: 0.5 },
      { transform: `translate(${page.left - at.left}px, ${Math.min(0, page.top - at.top)}px)`, opacity: 0 },
    ], { duration: 760, fill: 'both' })
    sheet.querySelector('.words')!.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: 'both' })
    toCommits(stage, sheet.querySelector<HTMLElement>('.ribbon')!)

    view.requestMeasure({
      read: () => fliers.map(({ from }) => (from <= view.state.doc.length ? view.coordsAtPos(from, 1) : null)),
      write: (goals) => {
        fliers.forEach(({ drawn, row }, i) => {
          const goal = goals[i]
          const delay = (SPREAD * i) / Math.max(fliers.length, 6)
          if (!goal) return void drawn.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, delay, fill: 'both' })
          const x = goal.left - at.left - row.left
          const y = (goal.top + goal.bottom) / 2 - at.top - row.top - row.height / 2
          const lift = Math.min(70, 18 + Math.hypot(x, y) * 0.2)
          const timing = { duration: FLIGHT, delay, fill: 'both' as const }
          // Sideways and upwards each have their own pace, which makes the way a curve.
          drawn.animate([{ translate: '0 0' }, { translate: `${x}px 0` }], { ...timing, easing: 'cubic-bezier(0.5, 0, 0.2, 1)' })
          drawn.animate([
            { transform: 'none', easing: 'cubic-bezier(0.3, 0, 0.6, 1)' },
            { transform: `translateY(${y * 0.35 - lift}px)`, offset: 0.45, easing: 'cubic-bezier(0.4, 0, 0.3, 1)' },
            { transform: `translateY(${y}px)` },
          ], timing)
          drawn.animate([{ opacity: 1 }, { opacity: 1, offset: 0.86 }, { opacity: 0 }], timing)
        })
      },
    })
    return FLIGHT + SPREAD + 400
  }
}

/** The name of the branch goes to the commits, where the merge is now. */
function toCommits(stage: HTMLElement, ribbon: HTMLElement): void {
  const folder = document.querySelector('#commits > summary')!
  const [from, to] = [ribbon.getBoundingClientRect(), folder.getBoundingClientRect()]
  const ink = ribbon.parentElement!.className.match(/ink-\w+/)?.[0] ?? ''
  stage.append(ribbon)
  ribbon.className = `ribbon ${ink}`
  place(ribbon, from)
  const flight = ribbon.animate([
    { transform: 'none', opacity: 1, easing: 'cubic-bezier(0.5, 0, 0.3, 1)' },
    { transform: `translate(${to.left + to.width / 2 - from.left - from.width / 2}px, ${to.top + to.height / 2 - from.top - from.height / 2}px) scale(0.35)`, opacity: 0.3 },
  ], { duration: 780, delay: 160, fill: 'both' })
  flight.onfinish = () => {
    ribbon.remove()
    folder.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(0.96)' }, { transform: 'scale(1)' }], { duration: 420, easing: 'ease-out' })
  }
}
