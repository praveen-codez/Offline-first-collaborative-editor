// Copies and pastes with formatting. Pasted HTML is only ever read: its words, and the few kinds of formatting
// this app has, are taken from a document that runs no scripts. Nothing of it reaches the page as HTML.
import { EditorView } from '@codemirror/view'
import type { Extension } from '@codemirror/state'
import type * as Y from 'yjs'
import { toHtml } from '../core/export.ts'
import { DEEPEST, PICTURE, readLineFormat, readPicture, readTextFormat, runsOf, safeLink, type Attributes, type LineFormat, type Run, type TextFormat } from '../core/format.ts'
import { textOf } from '../core/doc.ts'
import { canOpen, openAsNew } from './open-file.ts'
import { addPicture } from './pictures.ts'
import { formatText, insertPieces, type Piece } from './rich.ts'

const OURS = 'data-offline-editor'

export function clipboard(doc: Y.Doc, onProblem: (text: string) => void): Extension {
  const pictures = (view: EditorView, list: FileList | undefined): boolean => {
    const files = [...(list ?? [])].filter(({ type }) => type.startsWith('image/'))
    if (!files.length || view.state.readOnly) return false
    void (async () => {
      for (const file of files) {
        const problem = await addPicture(view, file, doc)
        if (problem) onProblem(problem)
      }
    })()
    return true
  }
  const copy = (event: ClipboardEvent, view: EditorView): boolean => {
    const { from, to, empty } = view.state.selection.main
    if (empty || !event.clipboardData) return false
    const html = `<div ${OURS}>${toHtml(slice(runsOf(textOf(doc)), from, to))}</div>`
    event.clipboardData.setData('text/html', html)
    event.clipboardData.setData('text/plain', view.state.sliceDoc(from, to).replaceAll(PICTURE, ''))
    event.preventDefault()
    if (event.type === 'cut' && !view.state.readOnly) view.dispatch(view.state.replaceSelection(''), { userEvent: 'delete.cut' })
    return true
  }
  return EditorView.domEventHandlers({
    copy,
    cut: copy,
    paste(event, view) {
      const data = event.clipboardData
      if (!data || view.state.readOnly) return false
      const plain = data.getData('text/plain')
      const link = /^\S+$/.test(plain) ? safeLink(plain) : null
      if (link && !view.state.selection.main.empty) {
        formatText(view, { link })
        event.preventDefault()
        return true
      }
      const pieces = readHtml(data.getData('text/html'))
      if (pieces.length) insertPieces(view, pieces, 'input.paste')
      else if (!pictures(view, data.files)) return false // the editor pastes plain text itself
      event.preventDefault()
      return true
    },
    drop(event, view) {
      // A file that can be opened becomes a new document, so that nothing here is written over.
      const file = [...(event.dataTransfer?.files ?? [])].find(canOpen)
      if (file) {
        event.preventDefault()
        void openAsNew(file, onProblem)
        return true
      }
      if (!pictures(view, event.dataTransfer?.files)) return false
      event.preventDefault()
      return true
    },
  })
}

function slice(runs: Run[], from: number, to: number): Run[] {
  return runs
    .filter((run) => run.from < to && run.to > from)
    .map((run) => ({ ...run, text: run.text.slice(Math.max(0, from - run.from), to - run.from) }))
}

const HEADINGS: Record<string, LineFormat['block']> = { H1: 'h1', H2: 'h2', H3: 'h3', H4: 'h3', H5: 'h3', H6: 'h3' }
const SKIP = new Set(['SCRIPT', 'STYLE', 'HEAD', 'TITLE', 'TEMPLATE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'SVG', 'BUTTON', 'SELECT', 'TEXTAREA'])
const LINES = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'TR', 'TABLE', 'BLOCKQUOTE', 'PRE', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN', 'ASIDE', 'NAV', 'FIGURE', 'FIGCAPTION', 'DL', 'DT', 'DD', ...Object.keys(HEADINGS)])

export function readHtml(html: string): Piece[] {
  if (!html) return []
  const page = new DOMParser().parseFromString(html, 'text/html') // inert: no scripts, no loading
  const ours = !!page.querySelector(`[${OURS}]`)
  const lines: { pieces: Piece[]; format: LineFormat }[] = []
  let line: Piece[] = []
  const finish = (format: LineFormat, evenIfEmpty = false) => {
    if (!line.length && !evenIfEmpty) return
    lines.push({ pieces: line, format })
    line = []
  }
  const add = (text: string, attributes: Attributes) => {
    if (text) line.push({ text, attributes })
  }

  const walk = (node: Node, look: TextFormat, format: LineFormat, exact: boolean): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? '').replaceAll(PICTURE, '')
      if (exact) {
        text.split('\n').forEach((part, i) => {
          if (i) finish(format, true)
          add(part, { ...look })
        })
        return
      }
      let words = text.replace(/[ \t\r\n\f]+/g, ' ')
      if (!line.length || line.at(-1)!.text.endsWith(' ')) words = words.trimStart()
      add(words, { ...look })
      return
    }
    if (!(node instanceof Element) && node.nodeType !== Node.ELEMENT_NODE) return
    const element = node as HTMLElement
    const tag = element.tagName.toUpperCase()
    if (SKIP.has(tag)) return
    if (tag === 'BR') return finish(format, true)
    if (tag === 'HR') {
      finish(format)
      return void lines.push({ pieces: [], format: { block: 'divider' } })
    }
    if (tag === 'IMG') return addImage(element as HTMLImageElement, look)
    if (tag === 'INPUT') return
    const inner = lookOf(element, tag, look, ours)
    const block = lineOf(element, tag, format)
    const own = LINES.has(tag)
    if (own) finish(format)
    for (const child of element.childNodes) walk(child, inner, block, exact || tag === 'PRE')
    if (tag === 'TD' || tag === 'TH') add('\t', {})
    if (own) finish(block)
  }
  const addImage = (image: HTMLImageElement, look: TextFormat) => {
    const width = Number.parseInt(image.style.width)
    const alt = image.alt.slice(0, 300)
    const attributes: Attributes = { image: image.getAttribute('src'), alt }
    if (image.style.width.endsWith('%') && width < 100) attributes.imageWidth = width
    const link = safeLink(image.getAttribute('src'))
    if (readPicture(attributes)) add(PICTURE, attributes)
    else if (link && alt) add(alt, { ...look, link }) // this page may not load pictures from other sites
  }
  walk(page.body, {}, {}, false)
  finish({})

  const pieces: Piece[] = []
  lines.forEach(({ pieces: inside, format }, i) => {
    const last = inside.at(-1)
    if (last && format.block !== 'code') last.text = last.text.replace(/[ \t]+$/, '')
    pieces.push(...inside.filter(({ text }) => text))
    if (i < lines.length - 1 || Object.keys(format).length) pieces.push({ text: '\n', attributes: { ...format } })
  })
  return pieces
}

function lookOf(element: HTMLElement, tag: string, outer: TextFormat, ours: boolean): TextFormat {
  const look: Attributes = { ...outer }
  const { style } = element
  const on = (key: string, value: unknown) => value && (look[key] = value)
  // Google Docs puts everything inside a <b> that is not bold.
  on('bold', (['B', 'STRONG', 'TH'].includes(tag) && style.fontWeight !== 'normal') || Number(style.fontWeight) >= 600 || style.fontWeight === 'bold')
  on('italic', ['I', 'EM', 'CITE'].includes(tag) || style.fontStyle === 'italic')
  on('underline', ['U', 'INS'].includes(tag) || (tag !== 'A' && style.textDecoration.includes('underline')))
  on('strike', ['S', 'STRIKE', 'DEL'].includes(tag) || style.textDecoration.includes('line-through'))
  on('mono', ['CODE', 'KBD', 'SAMP', 'TT'].includes(tag))
  on('script', tag === 'SUP' || style.verticalAlign === 'super' ? 'super' : tag === 'SUB' || style.verticalAlign === 'sub' ? 'sub' : '')
  if (tag === 'A') on('link', safeLink(element.getAttribute('href')))
  const color = hexOf(style.color)
  const behind = hexOf(style.backgroundColor)
  if (color && !isGrey(color)) look.color = color
  if (behind && !isGrey(behind)) look.highlight = behind
  if (tag === 'MARK' && !behind) look.highlight = '#ffe58a'
  if (ours) {
    // Other pages set these on everything, so they are only trusted when they were chosen in this app.
    on('size', Number.parseInt(style.fontSize))
    const family = style.fontFamily.toLowerCase()
    on('font', family.includes('georgia') ? 'serif' : family.includes('courier') ? 'mono' : family.includes('narrow') ? 'condensed' : family.includes('segoe print') ? 'casual' : '')
  }
  return readTextFormat(look)
}

function lineOf(element: HTMLElement, tag: string, outer: LineFormat): LineFormat {
  const line: Attributes = { ...outer }
  if (HEADINGS[tag]) line.block = HEADINGS[tag]
  if (tag === 'BLOCKQUOTE') line.block = 'quote'
  if (tag === 'PRE') line.block = 'code'
  if (tag === 'LI') {
    let depth = -1
    for (let up = element.parentElement; up; up = up.parentElement) if (/^(UL|OL)$/i.test(up.tagName)) depth++
    const box = element.querySelector<HTMLInputElement>(':scope > input[type=checkbox]')
    line.block = box ? 'check' : element.parentElement?.tagName.toUpperCase() === 'OL' ? 'number' : 'bullet'
    line.done = !!box?.checked
    line.indent = Math.min(DEEPEST, Math.max(0, depth))
  }
  if (element.style.textAlign) line.align = element.style.textAlign
  return readLineFormat(line)
}

function hexOf(color: string): string | null {
  const hex = /^#[0-9a-f]{6}$/i.exec(color)?.[0]
  if (hex) return hex.toLowerCase()
  const [, r, g, b, alpha] = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(color) ?? []
  if (!r || !g || !b || (alpha && Number(alpha) < 0.5)) return null
  return `#${[r, g, b].map((part) => Math.min(255, Number(part)).toString(16).padStart(2, '0')).join('')}`
}
/** Black, white and grey are nearly always the other page's defaults, not a choice. */
function isGrey(hex: string): boolean {
  const parts = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))
  return Math.max(...parts) - Math.min(...parts) < 24
}
