import { expect, test } from 'vitest'
import { PICTURE } from '../core/format.ts'
import { titleOf, withVersions } from '../core/title.ts'

test('the title is the first line with words in it', () => {
  expect(titleOf('Trip to the lake\nmore')).toBe('Trip to the lake')
  expect(titleOf(`\n  \n---\n${PICTURE}\n  Boats  and\toars \nmore`)).toBe('Boats and oars')
  expect(titleOf('படகுகள்\nmore')).toBe('படகுகள்')
})
test('a text without words has no title', () => {
  for (const text of ['', '\n\n', PICTURE, '... !']) expect(titleOf(text)).toBe('')
})
test('a long title is cut between whole letters', () => {
  const title = titleOf('🚣a'.repeat(50))
  expect([...title]).toHaveLength(60)
  expect(title.endsWith('🚣…') || title.endsWith('a…')).toBe(true)
})
test('a clash in the title shows every version', () => {
  const clash = (from: number, len: number, ...texts: string[]) => ({
    versions: texts.map((text, i) => ({ author: `Person ${i}`, note: `${i}:0`, text })), merged: '', visible: { from, len }, duplicates: null, emptied: null,
  })
  expect(withVersions('Boats: 67 and oars', [clash(7, 2, '6', '7')])).toBe('Boats: 6 / 7 and oars')
  expect(withVersions('Boats: 6 and 89', [clash(13, 2, '8', '9'), clash(7, 1, '6', '')])).toBe('Boats: 6 and 8 / 9')
  expect(withVersions('Boats', [])).toBe('Boats')
})
