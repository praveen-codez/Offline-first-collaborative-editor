// Every pair of colours that is used together has to be readable, in both themes.
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

const css = readFileSync(new URL('../web/styles/tokens.css', import.meta.url), 'utf8')
const read = (selector: string): Record<string, string> => {
  const block = css.slice(css.indexOf(`${selector} {`)).split('\n}')[0]!
  return Object.fromEntries([...block.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map(([, name, value]) => [name, value]))
}
const light = read(':root')
const dark = read(":root[data-theme='dark']")

/** Brightness as the WCAG defines it. */
function brightness(colour: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
function contrast(one: string, other: string): number {
  const [low, high] = [brightness(one), brightness(other)].sort((x, y) => x - y)
  return (high! + 0.05) / (low! + 0.05)
}

const PAGES = ['desk', 'sheet', 'raised', 'tint']
const INKS = Array.from({ length: 10 }, (_, i) => `ink-${i}`)
const TEXT: [string, string[]][] = [
  ...['text', 'quiet', 'link', 'good', 'bad', ...INKS].map((name): [string, string[]] => [name, PAGES]),
  ['text', ['added', 'removed', 'selection']],
  ['on-main', ['main', 'main-hover']],
  ['on-bar', ['bar']],
  ['on-offline', ['offline']],
  ['on-badge', ['badge']],
  ['text', ['under-one', 'under-other']], // the opening page has words on the strokes
  ['quiet', ['under-one', 'under-other']],
  ['on-found', ['found', 'found-now']],
  ['on-ink', ['good', 'bad', ...INKS]],
]
const SHAPES: [string, string[]][] = [
  ['control', PAGES],
  ['focus', PAGES],
  ...['main', '0', '1', '2', 'more'].map((name): [string, string[]] => [`lane-${name}`, ['desk', 'sheet']]),
]

test.each([['light', light], ['dark', dark]] as const)('the %s theme can be read', (_name, colours) => {
  const weak: string[] = []
  for (const [pairs, least] of [[TEXT, 4.5], [SHAPES, 3]] as const) {
    for (const [front, backs] of pairs) {
      for (const back of backs) {
        const got = contrast(colours[front]!, colours[back]!)
        if (!(got >= least)) weak.push(`${front} on ${back}: ${got.toFixed(2)}, needs ${least}`)
      }
    }
  }
  expect(weak).toEqual([])
})

test('both themes have the same colours', () => {
  expect(Object.keys(dark).sort()).toEqual(Object.keys(light).sort())
})
