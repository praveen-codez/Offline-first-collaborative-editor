// Rich text. The words stay ordinary characters in the shared text, so clashes and history work as before.
// How they look is stored as attributes on them. What a whole line looks like is stored on its line break.
//
// If two people format the same words differently without seeing each other, one format wins on every device.
// Attributes come from other people, so they are always checked before use.
import type * as Y from 'yjs'

export const FONTS = {
  serif: { name: 'Serif', css: "Georgia, 'Times New Roman', serif" },
  mono: { name: 'Typewriter', css: "'Courier New', Consolas, monospace" },
  condensed: { name: 'Narrow', css: "'Arial Narrow', 'Roboto Condensed', sans-serif" },
  casual: { name: 'Handwriting', css: "'Segoe Print', 'Bradley Hand', 'Comic Sans MS', cursive" },
} as const
export const SIZES = [10, 12, 14, 16, 18, 20, 24, 30, 36, 48, 64] as const
export const BLOCKS = {
  h1: 'Heading 1',
  h2: 'Heading 2',
  h3: 'Heading 3',
  quote: 'Quote',
  code: 'Code block',
  bullet: 'Bulleted list',
  number: 'Numbered list',
  check: 'Checklist',
  divider: 'Dividing line',
} as const
export const ALIGNS = { left: 'Left', center: 'Centre', right: 'Right', justify: 'Both sides' } as const
export const DEEPEST = 6

export type Font = keyof typeof FONTS
export type Block = keyof typeof BLOCKS
export type Align = keyof typeof ALIGNS

export interface TextFormat {
  bold?: true
  italic?: true
  underline?: true
  strike?: true
  mono?: true // code inside a sentence
  script?: 'super' | 'sub'
  font?: Font
  size?: number // CSS pixels
  color?: string // #rrggbb
  highlight?: string // #rrggbb
  link?: string
}
export interface LineFormat {
  block?: Block
  done?: true // checklists only
  indent?: number
  align?: Exclude<Align, 'left'>
}
/** A picture is one PICTURE character that carries these. The width is apart, so resizing does not store it twice. */
export interface Picture {
  src: string // data: address
  alt: string
  width: number // per cent of the line
}
export const PICTURE = '\ufffc'
export const LONGEST_PICTURE = 400_000 // characters of its data: address

export type Attributes = Record<string, unknown>
export interface Run {
  from: number
  to: number
  text: string
  attributes: Attributes
}

const COLOR = /^#[0-9a-f]{6}$/
const DATA_IMAGE = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+=*$/

/** The address if it is safe to open, or null. Never "javascript:" and the like. */
export function safeLink(address: unknown): string | null {
  if (typeof address !== 'string' || address.length > 2000) return null
  try {
    const url = new URL(address.trim())
    return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : null
  } catch {
    return null
  }
}

export function readTextFormat(a: Attributes): TextFormat {
  const format: TextFormat = {}
  for (const key of ['bold', 'italic', 'underline', 'strike', 'mono'] as const) if (a[key] === true) format[key] = true
  if (a.script === 'super' || a.script === 'sub') format.script = a.script
  if (typeof a.font === 'string' && Object.hasOwn(FONTS, a.font)) format.font = a.font as Font
  if (typeof a.size === 'number' && a.size >= 8 && a.size <= 96) format.size = Math.round(a.size)
  for (const key of ['color', 'highlight'] as const) if (typeof a[key] === 'string' && COLOR.test(a[key])) format[key] = a[key]
  const link = safeLink(a.link)
  if (link) format.link = link
  return format
}

export function readLineFormat(a: Attributes): LineFormat {
  const format: LineFormat = {}
  if (typeof a.block === 'string' && Object.hasOwn(BLOCKS, a.block)) format.block = a.block as Block
  if (a.done === true && format.block === 'check') format.done = true
  if (Number.isInteger(a.indent) && (a.indent as number) > 0) format.indent = Math.min(DEEPEST, a.indent as number)
  if (a.align === 'center' || a.align === 'right' || a.align === 'justify') format.align = a.align
  return format
}

export function readPicture(a: Attributes): Picture | null {
  if (typeof a.image !== 'string' || a.image.length > LONGEST_PICTURE || !DATA_IMAGE.test(a.image)) return null
  const width = typeof a.imageWidth === 'number' ? Math.min(100, Math.max(10, Math.round(a.imageWidth))) : 100
  return { src: a.image, alt: typeof a.alt === 'string' ? a.alt.slice(0, 300) : '', width }
}

/** The visible text, cut wherever the attributes change. */
export function runsOf(text: Y.Text): Run[] {
  let at = 0
  const runs: Run[] = []
  for (const { insert, attributes = {} } of text.toDelta() as { insert: unknown; attributes?: Attributes }[]) {
    const part = typeof insert === 'string' ? insert : PICTURE // this app only ever inserts strings
    runs.push({ from: at, to: (at += part.length), text: part, attributes })
  }
  return runs
}

export interface Line {
  from: number
  to: number // before the line break
  format: LineFormat
  number: number // its place in a numbered list, or 0
  runs: Run[]
}

/** The same, line by line, with numbered lists counted. The last line has no line break, so it is always plain. */
export function linesOf(runs: Run[]): Line[] {
  const lines: Line[] = []
  let line: Line = { from: 0, to: 0, format: {}, number: 0, runs: [] }
  const counts: number[] = [] // one for each depth
  const finish = (to: number, format: LineFormat) => {
    const depth = format.indent ?? 0
    if (format.block === 'number') {
      counts.length = depth + 1
      line.number = counts[depth] = (counts[depth] ?? 0) + 1
    } else if (format.block === 'bullet' || format.block === 'check') counts.length = Math.min(counts.length, depth)
    else counts.length = 0
    lines.push({ ...line, to, format })
    line = { from: to + 1, to: to + 1, format: {}, number: 0, runs: [] }
  }
  for (const { from, text, attributes } of runs) {
    let start = 0
    for (;;) {
      const end = text.indexOf('\n', start)
      const part = text.slice(start, end < 0 ? undefined : end)
      if (part) line.runs.push({ from: from + start, to: from + start + part.length, text: part, attributes })
      if (end < 0) break
      finish(from + end, readLineFormat(attributes))
      start = end + 1
    }
  }
  finish(runs.at(-1)?.to ?? 0, {})
  return lines
}

export const attributesAt = (runs: Run[], index: number): Attributes =>
  runs.find(({ from, to }) => from <= index && index < to)?.attributes ?? {}

/**
 * How text typed at a place should look: like the letter before it on the same line, or else the one after.
 * A link does not grow when someone types at its end.
 */
export function formatForTyping(runs: Run[], index: number): TextFormat {
  const at = (i: number) => {
    const run = i < 0 ? undefined : runs.find(({ from, to }) => from <= i && i < to)
    const letter = run?.text[i - run.from]
    return run && letter !== '\n' && letter !== PICTURE ? readTextFormat(run.attributes) : null
  }
  const before = at(index - 1)
  const after = at(index)
  const format = { ...(before ?? after ?? {}) }
  if (format.link && (format.link !== before?.link || format.link !== after?.link)) delete format.link
  return format
}

/** What a line break typed at a place should carry, so that the line it ends keeps its look. */
export function lineBreakFor(runs: Run[], index: number): LineFormat {
  for (const { from, to, text, attributes } of runs) {
    if (to <= index) continue
    if (text.includes('\n', Math.max(0, index - from))) return readLineFormat(attributes)
  }
  return {}
}
