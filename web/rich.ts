// Connects the editor to the shared text, and draws its formatting.
// This replaces the sync plugin of y-codemirror.next, which cannot say how inserted text should look.
import { Annotation, StateEffect, StateField, type Extension, type Range } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { ySyncAnnotation, ySyncFacet } from 'y-codemirror.next'
import type * as Y from 'yjs'
import {
  attributesAt,
  FONTS,
  formatForTyping,
  lineBreakFor,
  linesOf,
  PICTURE,
  readPicture,
  readTextFormat,
  runsOf,
  type Attributes,
  type Line,
  type LineFormat,
  type Picture,
  type Run,
  type TextFormat,
} from '../core/format.ts'
import { unlockedParts } from './clash-box.ts'
import { make } from './dom.ts'

/** Text to insert, cut wherever its look changes. A line break carries the look of the line it ends. */
export interface Piece {
  text: string
  attributes: Attributes
}
/** Goes with a transaction that makes one change, to say how the inserted text looks. */
export const insertedAs = Annotation.define<Piece[]>()

/** Formatting chosen with nothing selected. It applies to whatever is typed next. */
const setNext = StateEffect.define<TextFormat | null>()
const nextFormat = StateField.define<TextFormat | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setNext)) return effect.value
    if (tr.annotation(ySyncAnnotation)) return value // someone else typed
    return tr.docChanged || tr.selection ? null : value
  },
})

type Delta = { insert?: unknown; delete?: number; retain?: number }[]

class RichText {
  runs: Run[]
  lines: Line[]
  decorations: DecorationSet
  private readonly view: EditorView
  private readonly text: Y.Text
  private readonly origin: object
  private typing = false
  /** The look of the line that Enter just ended, for whatever is typed on the new, still empty one. */
  private carried: { at: number; look: TextFormat } | null = null
  private readonly observer = (event: Y.YTextEvent) => {
    if (this.typing) return // the editor has this change already
    let at = 0
    const changes: { from: number; to: number; insert: string }[] = []
    for (const { insert, delete: removed, retain = 0 } of event.delta as Delta) {
      if (insert !== undefined) changes.push({ from: at, to: at, insert: typeof insert === 'string' ? insert : PICTURE })
      else if (removed) changes.push({ from: at, to: (at += removed), insert: '' })
      else at += retain
    }
    this.view.dispatch({ changes, annotations: ySyncAnnotation.of(this.origin as never) })
  }

  constructor(view: EditorView) {
    const conf = view.state.facet(ySyncFacet)
    this.view = view
    this.origin = conf
    this.text = conf.ytext
    this.runs = runsOf(this.text)
    this.lines = linesOf(this.runs)
    this.decorations = this.draw(view)
    this.text.observe(this.observer)
  }
  destroy(): void {
    this.text.unobserve(this.observer)
  }

  update(update: ViewUpdate): void {
    const fromOutside = update.transactions.some((tr) => tr.annotation(ySyncAnnotation))
    const was = this.carried
    if (!fromOutside && (update.docChanged || update.selectionSet)) this.carried = null
    else if (this.carried) this.carried.at = update.changes.mapPos(this.carried.at, 1)
    if (update.docChanged && !fromOutside) this.write(update, was)
    if (update.docChanged || fromOutside) {
      this.runs = runsOf(this.text)
      this.lines = linesOf(this.runs)
    }
    if (update.docChanged || fromOutside || update.viewportChanged) this.decorations = this.draw(update.view)
  }

  /** Formats without changing any letters. \`from\` and \`to\` are positions in the text. */
  change(work: (text: Y.Text) => void): void {
    this.text.doc!.transact(() => work(this.text), this.origin)
  }

  /** Copies what was typed into the shared text. */
  private write({ changes, transactions, startState, state }: ViewUpdate, was: RichText['carried']): void {
    const given = transactions.map((tr) => tr.annotation(insertedAs)).find(Boolean)
    const { from, empty } = startState.selection.main
    const next = startState.field(nextFormat) ?? (empty ? was?.at === from ? was.look : null : null)
    this.typing = true
    this.text.doc!.transact(() => {
      let shift = 0
      changes.iterChanges((from, to, _fromB, _toB, insert) => {
        const typed = insert.sliceString(0, insert.length, '\n')
        const pieces = given?.map(({ text }) => text).join('') === typed ? given! : this.lookOf(typed, from, to, next)
        if (to > from) this.text.delete(from + shift, to - from)
        let at = from + shift
        for (const { text, attributes } of pieces) {
          this.text.insert(at, text, { ...attributes }) // a copy, as Yjs adds to it
          at += text.length
        }
        shift += typed.length - (to - from)
      })
    }, this.origin)
    this.typing = false
    const { head } = state.selection.main
    if (empty && head === from + 1 && state.sliceDoc(from, head) === '\n' && transactions.some((tr) => tr.isUserEvent('input'))) {
      const { link: _link, ...look } = next ?? formatForTyping(this.runs, from)
      if (Object.keys(look).length) this.carried = { at: head, look }
    }
  }
  /** How the next letter would look, if that does not follow from the letters around it. */
  chosenAt(at: number): TextFormat | null {
    return this.view.state.field(nextFormat) ?? (this.carried?.at === at ? this.carried.look : null)
  }

  private lookOf(typed: string, from: number, to: number, next: TextFormat | null): Piece[] {
    const replaced = attributesAt(this.runs, from)
    const letters = next ?? (to > from && !replaced.block ? readTextFormat(replaced) : formatForTyping(this.runs, from))
    const { done: _done, ...line } = lineBreakFor(this.runs, to)
    return typed
      .split(/(\n)/)
      .filter(Boolean)
      .map((text) => ({ text, attributes: { ...(text === '\n' ? line : letters) } }))
  }

  private draw({ visibleRanges }: EditorView): DecorationSet {
    const found: Range<Decoration>[] = []
    for (const { from, to } of visibleRanges) {
      for (const line of this.lines) {
        if (line.to < from || line.from > to) continue
        const look = lineLook(line)
        if (look) found.push(look.range(line.from))
        if (line.format.block === 'check') {
          found.push(Decoration.widget({ widget: new Tick(!!line.format.done), side: -1 }).range(line.from))
        }
        for (const run of line.runs) {
          if (run.text.includes(PICTURE)) {
            const picture = readPicture(run.attributes)
            for (let i = 0; i < run.text.length; i++) {
              if (run.text[i] !== PICTURE) continue
              found.push(Decoration.replace({ widget: new PictureBox(picture) }).range(run.from + i, run.from + i + 1))
            }
          } else {
            const look = letterLook(readTextFormat(run.attributes))
            if (look) found.push(look.range(run.from, run.to))
          }
        }
      }
    }
    return Decoration.set(found, true)
  }
}

export const richText = ViewPlugin.fromClass(RichText, { decorations: (plugin) => plugin.decorations })
export const richState: Extension = nextFormat

function letterLook(f: TextFormat): Decoration | null {
  const classes = (['bold', 'italic', 'underline', 'strike', 'mono'] as const).filter((key) => f[key]).map((key) => `f-${key}`)
  if (f.script) classes.push(`f-${f.script}`)
  if (f.link) classes.push('f-link')
  if (f.color) classes.push('f-color')
  if (f.highlight) classes.push('f-highlight')
  const style = [
    f.font && `font-family:${FONTS[f.font].css}`,
    f.size && `font-size:${f.size / 16}rem`,
    f.color && `--color:${f.color}`, // styles/text.css draws these two, as the dark theme needs lighter letters
    f.highlight && `--highlight:${f.highlight}`,
  ].filter(Boolean)
  if (!classes.length && !style.length) return null
  const attributes: Record<string, string> = {}
  if (style.length) attributes.style = style.join(';')
  if (f.link) attributes.title = `${f.link} (Ctrl+click to open)`
  return Decoration.mark({ class: classes.join(' '), attributes })
}

function lineLook({ format: { block, align, indent = 0, done }, number }: Line): Decoration | null {
  if (!block && !align && !indent) return null
  const attributes: Record<string, string> = {}
  if (indent) attributes.style = `--indent:${indent}`
  if (block === 'number') attributes['data-mark'] = `${indent % 2 ? lettersFor(number) : number}.`
  if (block === 'bullet') attributes['data-mark'] = ['•', '◦', '▪'][indent % 3]!
  const names = ['rich', block && `l-${block}`, align && `a-${align}`, done && 'done'].filter(Boolean)
  return Decoration.line({ class: names.join(' '), attributes })
}

/** 1 is a, 26 is z, 27 is aa. */
const lettersFor = (n: number): string => (n < 1 ? '' : lettersFor(Math.floor((n - 1) / 26)) + String.fromCharCode(97 + ((n - 1) % 26)))

class PictureBox extends WidgetType {
  private readonly picture: Picture | null
  constructor(picture: Picture | null) {
    super()
    this.picture = picture
  }
  override eq({ picture }: PictureBox): boolean {
    const mine = this.picture
    return picture?.src === mine?.src && picture?.alt === mine?.alt && picture?.width === mine?.width
  }
  override toDOM(view: EditorView): HTMLElement {
    if (!this.picture) return make('span', 'no-picture', 'Picture that cannot be shown')
    const image = document.createElement('img')
    image.className = 'picture'
    image.src = this.picture.src // checked: only a data: picture gets this far
    image.alt = this.picture.alt
    image.style.width = `${this.picture.width}%`
    image.addEventListener('load', () => view.requestMeasure())
    image.addEventListener('mousedown', (event) => {
      event.preventDefault()
      const at = view.posAtDOM(image)
      view.dispatch({ selection: { anchor: at, head: at + 1 } })
      view.focus()
    })
    return image
  }
}

class Tick extends WidgetType {
  private readonly done: boolean
  constructor(done: boolean) {
    super()
    this.done = done
  }
  override eq({ done }: Tick): boolean {
    return done === this.done
  }
  override ignoreEvent(): boolean {
    return true
  }
  override toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.checked = this.done
    box.className = 'tick'
    box.setAttribute('aria-label', 'Done')
    box.addEventListener('mousedown', (event) => event.preventDefault()) // the cursor stays where it is
    box.addEventListener('click', (event) => {
      event.preventDefault() // drawn again from the shared text
      if (view.state.readOnly) return
      const line = view.state.doc.lineAt(view.posAtDOM(box))
      formatLinesAt(view, line.from, line.from, { done: this.done ? null : true })
    })
    return box
  }
}

/* What the toolbar and keyboard do */

export interface Look {
  text: TextFormat // only what all of the selection shares
  line: LineFormat
  picture: { at: number; picture: Picture } | null
}

export function lookAt(view: EditorView): Look {
  const { runs, lines } = view.plugin(richText)!
  const { from, to, empty } = view.state.selection.main
  const touched = lines.filter((line) => line.from <= to && line.to >= from)
  const line = shared(touched.map(({ format }) => format)) as LineFormat
  if (empty) {
    return { text: view.plugin(richText)!.chosenAt(from) ?? formatForTyping(runs, from), line, picture: null }
  }
  const parts = runs.filter((run) => run.from < to && run.to > from)
  const picture = to - from === 1 && view.state.sliceDoc(from, to) === PICTURE ? readPicture(parts[0]!.attributes) : null
  const letters = parts.filter(({ text, from: start }) => /[^\n]/.test(text.slice(Math.max(0, from - start), to - start)))
  return {
    text: shared(letters.map(({ attributes }) => readTextFormat(attributes))) as TextFormat,
    line,
    picture: picture && { at: from, picture },
  }
}

function shared(formats: object[]): object {
  const [first = {}, ...rest] = formats
  return Object.fromEntries(Object.entries(first).filter(([key, value]) => rest.every((f) => (f as Attributes)[key] === value)))
}

/** Each key with its new value, or null to remove it. */
type Patch = Record<string, string | number | true | null>

export function formatText(view: EditorView, patch: Patch): void {
  if (view.state.readOnly) return
  const { from, to, empty } = view.state.selection.main
  if (empty) {
    const next = { ...lookAt(view).text, ...patch } as Attributes
    view.dispatch({ effects: setNext.of(readTextFormat(next)) })
    return
  }
  const parts = unlockedParts(view.state, from, to)
  separately(view, () =>
    view.plugin(richText)!.change((text) => {
      for (const part of parts) text.format(part.from, part.to - part.from, { ...patch })
    }),
  )
}

export function toggleText(view: EditorView, key: 'bold' | 'italic' | 'underline' | 'strike' | 'mono'): boolean {
  formatText(view, { [key]: lookAt(view).text[key] ? null : true })
  return true
}
export function toggleScript(view: EditorView, script: 'super' | 'sub'): void {
  formatText(view, { script: lookAt(view).text.script === script ? null : script })
}

export function formatLines(view: EditorView, patch: Patch): void {
  const { from, to } = view.state.selection.main
  formatLinesAt(view, from, to, patch)
}

function formatLinesAt(view: EditorView, from: number, to: number, patch: Patch): void {
  if (view.state.readOnly) return
  const rich = view.plugin(richText)!
  const { doc } = view.state
  const touched = rich.lines.filter((line) => line.from <= to && line.to >= from)
  separately(view, () =>
    rich.change((text) => {
      for (const { to: end } of touched) {
        // The last line has no line break to carry its look, so it gets one.
        if (end === doc.length) text.insert(end, '\n', withoutNulls(patch))
        else if (unlockedParts(view.state, end, end + 1).length) text.format(end, 1, { ...patch })
      }
    }),
  )
}
const withoutNulls = (patch: Patch): Attributes => Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== null))

/** Turns a kind of line on, or off if every selected line has it already. */
export function toggleBlock(view: EditorView, block: NonNullable<LineFormat['block']>): boolean {
  formatLines(view, { block: lookAt(view).line.block === block ? null : block, done: null })
  return true
}
export function indentLines(view: EditorView, by: 1 | -1): boolean {
  const depth = (lookAt(view).line.indent ?? 0) + by
  formatLines(view, { indent: depth > 0 ? Math.min(6, depth) : null })
  return true
}
export function clearFormatting(view: EditorView): void {
  const nothing = { bold: null, italic: null, underline: null, strike: null, mono: null, script: null, font: null, size: null }
  formatText(view, { ...nothing, color: null, highlight: null, link: null })
  if (!view.state.selection.main.empty) formatLines(view, { block: null, done: null, indent: null, align: null })
}

/** With only a cursor inside a link, selects the whole link, so that changes apply to all of it. */
export function selectWholeLink(view: EditorView): void {
  const { head, empty } = view.state.selection.main
  const link = lookAt(view).text.link
  if (!empty || !link) return
  const { runs } = view.plugin(richText)!
  const has = (run: Run | undefined) => !!run && readTextFormat(run.attributes).link === link
  let first = runs.findIndex((run) => run.from <= head && head <= run.to && has(run))
  let last = first
  while (has(runs[first - 1])) first--
  while (has(runs[last + 1])) last++
  view.dispatch({ selection: { anchor: runs[first]!.from, head: runs[last]!.to } })
}

/** Changes the picture itself, such as its description. */
export function changePicture(view: EditorView, at: number, patch: { alt?: string; imageWidth?: number }): void {
  if (view.state.readOnly || view.state.sliceDoc(at, at + 1) !== PICTURE) return
  separately(view, () => view.plugin(richText)!.change((text) => text.format(at, 1, { ...patch })))
}

/** Puts text with its own look in place of the selection. */
export function insertPieces(view: EditorView, pieces: Piece[], userEvent = 'input'): void {
  const { from, to } = view.state.selection.main
  const insert = pieces.map(({ text }) => text).join('')
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    annotations: insertedAs.of(pieces),
    userEvent,
    scrollIntoView: true,
  })
}

/** Makes sure that undo takes back this step alone, not the typing before it. */
const undoSteps = new WeakMap<EditorView, Y.UndoManager>()
export const useUndo = (view: EditorView, undo: Y.UndoManager): void => void undoSteps.set(view, undo)
/** After a pick: it is not part of undo, so an undo would otherwise take back something typed long before it. */
export const forgetUndo = (view: EditorView): void => undoSteps.get(view)?.clear()
/** Changes the shared text from outside the editor, as one step that can be undone. */
export function editText(view: EditorView, work: (text: Y.Text) => void): void {
  if (view.state.readOnly) return
  separately(view, () => view.plugin(richText)!.change(work))
}
/** A change made for the person, such as a correction: typed as if by them, and undone on its own. */
export function replaceAsOneStep(view: EditorView, from: number, to: number, insert: string): void {
  if (view.state.readOnly) return
  separately(view, () => view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: 'input.correct', scrollIntoView: true }))
}
function separately(view: EditorView, work: () => void): void {
  const undo = undoSteps.get(view)
  undo?.stopCapturing()
  work()
  undo?.stopCapturing()
}

/* Keys that behave differently in formatted lines */

const lineHere = (view: EditorView): { line: Line; previous: Line | undefined; at: number } | null => {
  const { head, empty } = view.state.selection.main
  if (!empty || view.state.readOnly) return null
  const { lines } = view.plugin(richText)!
  const i = lines.findIndex(({ from, to }) => from <= head && head <= to)
  return i < 0 ? null : { line: lines[i]!, previous: lines[i - 1], at: head }
}

/** Enter: leaves an empty list item, and starts an ordinary line after a heading or a finished task. */
export function enter(view: EditorView): boolean {
  const here = lineHere(view)
  const block = here?.line.format.block
  if (!here || !block) return false
  const { line, at } = here
  if (line.from === line.to && block !== 'divider' && block !== 'code') {
    formatLines(view, { block: null, done: null, indent: null })
    return true
  }
  const endsHere = ['h1', 'h2', 'h3', 'divider'].includes(block) && at === line.to
  const startsHere = ['h1', 'h2', 'h3'].includes(block) && at === line.from
  if (!endsHere && !startsHere && !line.format.done) return false
  insertPieces(view, [{ text: '\n', attributes: startsHere ? {} : { ...line.format } }])
  if (endsHere) formatLines(view, { block: null })
  else if (line.format.done) formatLines(view, { done: null })
  return true
}

/** Backspace at the start of a line: first removes its look, and joining keeps the look of the line above. */
export function backspace(view: EditorView): boolean {
  const here = lineHere(view)
  if (!here || here.at !== here.line.from) return false
  const { line, previous, at } = here
  if (line.format.indent) return indentLines(view, -1)
  if (line.format.block) {
    formatLines(view, { block: null, done: null })
    return true
  }
  const above = previous?.format.block
  if (!previous || !above || above === 'divider' || previous.from === previous.to) return false
  view.dispatch({ changes: { from: at - 1, to: at }, userEvent: 'delete.backward' })
  if (view.state.doc.lineAt(at - 1).to < view.state.doc.length) formatLines(view, { ...previous.format })
  return true
}

/** Tab only does something in lists, so that keyboard users can still leave the editor with it. */
export function tab(by: 1 | -1): (view: EditorView) => boolean {
  return (view) => {
    const block = view.state.readOnly ? undefined : lookAt(view).line.block
    return block === 'bullet' || block === 'number' || block === 'check' ? indentLines(view, by) : false
  }
}

const STARTS: Record<string, LineFormat['block']> = {
  '#': 'h1', '##': 'h2', '###': 'h3', '-': 'bullet', '*': 'bullet', '1.': 'number', '[]': 'check', '>': 'quote',
}
/** "- " at the start of a line makes a list, and so on. */
export const quickStarts = EditorView.inputHandler.of((view, from, to, typed) => {
  const here = typed === ' ' && from === to ? lineHere(view) : null
  if (!here || here.line.format.block) return false
  const start = view.state.sliceDoc(here.line.from, from)
  const block = STARTS[start]
  if (!block) return false
  view.dispatch({ changes: { from: here.line.from, to: from }, userEvent: 'input.type' })
  formatLines(view, { block })
  return true
})
