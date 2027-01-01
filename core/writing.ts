// Spelling and grammar: which text is checked, and which findings are shown. The engine that finds them runs in a
// worker (web/writing-engine.ts). Findings are worked out on each device and never stored or sent.
import { PICTURE, readTextFormat, type Line } from './format.ts'

export interface Suggestion {
  kind: 'replace' | 'remove' | 'after'
  text: string
}
/** One thing the engine found. Positions count the same way as in JavaScript strings. */
export interface Finding {
  from: number
  to: number
  text: string // the words in question
  kind: string // the engine's name for the sort of problem
  message: string
  suggestions: Suggestion[]
}
interface Range {
  from: number
  to: number
}
/** One line of the document, checked on its own. */
export interface Paragraph {
  from: number // where it starts in the document
  text: string
  skipped: Range[] // within `text`: code, links, pictures and addresses
}

export const DIALECTS = ['American', 'British', 'Australian', 'Canadian', 'Indian'] as const
export type Dialect = (typeof DIALECTS)[number]
const BY_COUNTRY: Record<string, Dialect> = { IN: 'Indian', GB: 'British', IE: 'British', NZ: 'British', ZA: 'British', AU: 'Australian', CA: 'Canadian' }
export const dialectFor = (language: string): Dialect => (language.startsWith('en-') && BY_COUNTRY[language.slice(3, 5).toUpperCase()]) || 'American'

const LATIN = /\p{Script=Latin}/u
const OTHER_SCRIPT = /(?!\p{Script=Latin})\p{L}/u
const ADDRESS = /(?:https?:\/\/|www\.)\S+|\S+@\S+\.\S+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|edu|gov|in|io|dev|app|co)\b(?:\/\S*)?/gi

export function paragraphsOf(lines: Line[]): Paragraph[] {
  return lines.flatMap(({ from, format, runs }) => {
    const text = runs.map((run) => run.text).join('')
    if (format.block === 'code' || !LATIN.test(text)) return []
    const skipped: Range[] = []
    for (const run of runs) {
      const { mono, link } = readTextFormat(run.attributes)
      if (mono || link) skipped.push({ from: run.from - from, to: run.to - from })
    }
    for (const match of text.matchAll(ADDRESS)) skipped.push({ from: match.index, to: match.index + match[0].length })
    for (let at = text.indexOf(PICTURE); at >= 0; at = text.indexOf(PICTURE, at + 1)) skipped.push({ from: at, to: at + 1 })
    return [{ from, text, skipped }]
  })
}

const ADVICE = new Set(['Style', 'Readability', 'Enhancement'])
export const isSpelling = (kind: string): boolean => kind === 'Spelling' || kind === 'Typo'
/** "Ignore" is about these words with this message, wherever they are. */
export const ignoreKey = ({ message, text }: Finding): string => JSON.stringify([message, text])
/** The form of a word that names and the word list hold. */
export const wordKey = (word: string): string => word.replace(/['’]s$/i, '').toLowerCase()

export interface Rules {
  words: ReadonlySet<string> // added by this person, as `wordKey` writes them
  names: Iterable<string> // people in the document
  ignored: ReadonlySet<string>
  clashes: Range[] // open ones, where nothing may be drawn
  typing: number | null // where this person is typing now
}

/** The findings to show, placed in the whole document. `found` gives nothing for a line not checked yet. */
export function problemsIn(paragraphs: Paragraph[], found: (text: string) => Finding[] | undefined, { words, names, ignored, clashes, typing }: Rules): Finding[] {
  const known = new Set([...names].flatMap((name) => name.split(/\s+/)).map(wordKey))
  const isName = (text: string): boolean => {
    const parts = text.split(/[^\p{L}\p{M}'’]+/u).filter(Boolean)
    return !!parts.length && parts.every((part) => known.has(wordKey(part)))
  }
  return paragraphs.flatMap(({ from: start, text, skipped }) =>
    (found(text) ?? []).flatMap((finding) => {
      const { from, to } = finding
      const at = { ...finding, from: start + from, to: start + to }
      const hidden =
        ADVICE.has(finding.kind) ||
        OTHER_SCRIPT.test(finding.text) ||
        skipped.some((range) => from < range.to && range.from < to) ||
        isName(finding.text) ||
        (isSpelling(finding.kind) && words.has(wordKey(finding.text))) ||
        ignored.has(ignoreKey(finding)) ||
        // Touching is enough: a mark beside a clash would draw its box again and lose a half typed answer.
        clashes.some((clash) => at.from <= clash.to && clash.from <= at.to) ||
        (typing !== null && at.from <= typing && typing <= at.to)
      return hidden ? [] : [at]
    }),
  )
}

/** What a suggestion does to the text. */
export function changeFor({ from, to }: Range, { kind, text }: Suggestion): Range & { insert: string } {
  return kind === 'after' ? { from: to, to, insert: text } : { from, to, insert: kind === 'remove' ? '' : text }
}
