// The public page: what goes on it, and how the page and the server agree on which text it is.
import { expect, test } from 'vitest'
import { createDoc, textOf } from '../core/doc.ts'
import { isPageName, pageOf, versionOf, withReport } from '../core/publish.ts'

const textWith = (words: string) => {
  const text = textOf(createDoc())
  text.insert(0, words)
  return text
}

test('the page holds the words as words, with the first line as its title', () => {
  const page = pageOf(textWith('Boats\n<script>alert(1)</script>'))
  expect(page).toContain('<title>Boats</title>')
  expect(page).toContain('&lt;script&gt;')
  expect(page).not.toContain('<script>')
})

test('deleted words are not on the page', () => {
  const text = textWith('Boats and secrets')
  text.delete(5, 12)
  expect(pageOf(text)).not.toContain('secrets')
})

test('the version follows the text', async () => {
  const [one, same, other] = await Promise.all(['Boats', 'Boats', 'Boat'].map((words) => versionOf(pageOf(textWith(words)))))
  expect(one).toMatch(/^[0-9a-f]{64}$/)
  expect(same).toBe(one)
  expect(other).not.toBe(one)
})

test('the served page can be reported', () => {
  const name = '0123456789abcdef'
  const served = withReport(pageOf(textWith('Costs $& and $1')), name)
  expect(isPageName(name)).toBe(true)
  expect(isPageName('../admin')).toBe(false)
  expect(served).toContain(`action="/p/${name}/report"`)
  expect(served).toContain('Costs $&amp; and $1')
  expect(served.endsWith('</body></html>')).toBe(true)
})
