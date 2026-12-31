// Plays the document being written, one edit at a time, each person's words in their colour.
import type * as Y from 'yjs'
import { choices, findClashes, type CanSettle } from '../core/clashes.ts'
import { FONTS, linesOf, readPicture, readTextFormat, type Line, type Run } from '../core/format.ts'
import type { OwnerPolicy } from '../core/policy.ts'
import { runsAt, traceOf, type Trace } from '../core/trace.ts'
import { element, inkOf, make, setText } from './dom.ts'

const STEP = 450 // ms between two edits while playing
const LONGEST_PLAY = 30_000 // ms: a long history goes faster

/** One line with its look. Words and attributes come from others, so they are read by core/format.ts and set as text. */
function drawLine({ format, number, runs }: Line): HTMLElement {
  const { block, done, indent = 0, align } = format
  const line = make('div', block ? `replay-line r-${block}` : 'replay-line')
  if (align) line.style.textAlign = align
  if (indent) line.style.marginLeft = `${indent * 1.5}em`
  const mark = block === 'bullet' ? '• ' : block === 'number' ? `${number}. ` : block === 'check' ? (done ? '☑ ' : '☐ ') : ''
  if (mark) line.append(mark)
  line.append(...runs.map(drawRun))
  if (!line.firstChild) line.append(make('br'))
  return line
}

function drawRun({ text, attributes }: Run): Node {
  const author = String(attributes.by)
  const picture = readPicture(attributes)
  if (picture) {
    const image = document.createElement('img')
    image.src = picture.src
    image.alt = picture.alt
    image.style.width = `${picture.width}%`
    image.title = author
    return image
  }
  const f = readTextFormat(attributes)
  const looks = [f.bold && 'f-bold', f.italic && 'f-italic', f.mono && 'f-mono', f.script && `f-${f.script}`]
  const piece = make('span', [inkOf(author), ...looks.filter(Boolean)].join(' '), text)
  piece.title = author
  piece.style.textDecorationLine = [(f.underline || f.link) && 'underline', f.strike && 'line-through'].filter(Boolean).join(' ')
  if (f.font) piece.style.fontFamily = FONTS[f.font].css
  if (f.size) piece.style.fontSize = `${f.size}px`
  if (f.highlight) piece.style.background = f.highlight
  return piece
}

export function replayWindow(doc: Y.Doc, policy: OwnerPolicy): () => void {
  const dialog = element<HTMLDialogElement>('replay-window')
  const slider = element<HTMLInputElement>('replay-slider')
  const play = element('replay-play')
  let trace: Trace
  let settles: CanSettle
  let timer: ReturnType<typeof setInterval> | undefined

  const stop = () => {
    clearInterval(timer)
    timer = undefined
    setText('replay-play', 'Play')
  }
  const draw = () => {
    const step = Number(slider.value)
    const note = trace.notes[step - 1]
    element('replay-text').replaceChildren(...linesOf(runsAt(trace, step)).map(drawLine))
    const who = !note ? 'Before anything was typed' : `${note.author} ${settles(note) ? 'settled a clash' : 'edited'}${note.online ? '' : ' while offline'}`
    setText('replay-who', `${step} of ${trace.notes.length}: ${who}`)
    element('replay-who').className = note ? inkOf(note.author) : ''
    const clashes = findClashes(doc, settles, trace.notes.slice(0, step)).filter((clash) => !clash.duplicates)
    element('replay-clashes').replaceChildren(...clashes.map((clash) => {
      const row = make('li', '', 'Clash: ')
      choices(clash).forEach(({ authors, text }, i) => {
        if (i) row.append(' or ')
        row.append(make('span', inkOf(authors[0]!), `${authors.join(', ')}: ${text || '(deleted)'}`))
      })
      return row
    }))
  }
  const forward = () => {
    if (Number(slider.value) >= trace.notes.length) return stop()
    slider.value = String(Number(slider.value) + 1)
    draw()
  }

  play.addEventListener('click', () => {
    if (timer) return stop()
    if (Number(slider.value) >= trace.notes.length) slider.value = '0'
    setText('replay-play', 'Pause')
    timer = setInterval(forward, Math.min(STEP, Math.max(40, LONGEST_PLAY / trace.notes.length)))
    forward()
  })
  slider.addEventListener('input', () => {
    stop()
    draw()
  })
  element('replay-close').addEventListener('click', () => dialog.close())
  dialog.addEventListener('close', stop)

  const open = async () => {
    settles = await policy.validPicks()
    trace = traceOf(doc) // as it is now: edits that arrive while watching are in the next replay
    slider.max = slider.value = String(trace.notes.length)
    draw()
    dialog.showModal()
  }
  return () => void open().catch(console.error)
}
