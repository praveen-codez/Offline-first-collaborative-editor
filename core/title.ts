// A document has no title of its own: the first line with words in it is the title, so nothing extra has to be merged.
import { choices, type Clash } from './clashes.ts'
import { PICTURE } from './format.ts'

const LONGEST = 60 // letters

/** The title of a text, or '' if there are no words in it yet. */
export function titleOf(text: string): string {
  for (const line of text.split('\n')) {
    if (!/[\p{L}\p{N}]/u.test(line)) continue
    const letters = [...line.replaceAll(PICTURE, ' ').replace(/\s+/g, ' ').trim()] // whole emoji
    return letters.length > LONGEST ? `${letters.slice(0, LONGEST - 1).join('').trimEnd()}…` : letters.join('')
  }
  return ''
}

/** The next few lines after the title, enough for a small picture of the page. */
export function wordsAfterTitle(text: string): string {
  const lines = text.split('\n').map((line) => line.replaceAll(PICTURE, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean)
  const start = lines.findIndex((line) => /[\p{L}\p{N}]/u.test(line)) + 1
  return start ? [...lines.slice(start, start + 9).join('\n')].slice(0, 240).join('') : ''
}

/** A text in which each open clash shows its versions, as "6 / 7". The document itself holds them run together. */
export function withVersions(text: string, clashes: readonly Clash[]): string {
  let shown = ''
  let at = 0
  for (const clash of [...clashes].sort((x, y) => x.visible.from - y.visible.from)) {
    const { from, len } = clash.visible
    if (from < at) continue
    shown += text.slice(at, from) + choices(clash).map((version) => version.text).filter(Boolean).join(' / ')
    at = from + len
  }
  return shown + text.slice(at)
}
