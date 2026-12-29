import { expect, test } from 'vitest'
import { RecentDocuments } from '../web/recent.ts'

const id = (n: number) => n.toString(16).padStart(32, '0')
const BRANCH = 'c0ffee000001'

function storage(kept: Record<string, string> = {}) {
  const map = new Map(Object.entries(kept))
  return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value), removeItem: (key: string) => void map.delete(key) }
}

test('the document opened last comes first, once, and twelve are kept', () => {
  const recent = new RecentDocuments(storage())
  for (let n = 0; n < 14; n++) recent.opened(id(n), `Plan ${n}`)
  recent.opened(id(5), 'Plan 5')
  expect(recent.all).toHaveLength(12)
  expect(recent.all.slice(0, 3).map(({ title }) => title)).toEqual(['Plan 5', 'Plan 13', 'Plan 12'])
})
test('a new title does not change the order', () => {
  const recent = new RecentDocuments(storage())
  recent.opened(id(1), 'One')
  recent.opened(id(2), 'Two')
  recent.retitle(id(1), 'Uno')
  expect(recent.all).toEqual([{ place: id(2), title: 'Two' }, { place: id(1), title: 'Uno' }])
})
test('branches of one document share an entry, which remembers the open branch', () => {
  const recent = new RecentDocuments(storage())
  recent.opened(id(1), 'One')
  recent.opened(`${id(1)}/${BRANCH}`, '')
  expect(recent.all).toEqual([{ place: `${id(1)}/${BRANCH}`, title: 'One' }])
  recent.forget(id(1))
  expect(recent.all).toEqual([])
})
test('the last document of an older version is not lost, and does not come back once cleared', () => {
  const recent = new RecentDocuments(storage({ 'last-document': id(7) }))
  expect(recent.all).toEqual([{ place: id(7), title: '' }])
  recent.clear()
  expect(recent.all).toEqual([])
})
test('the first words of a document are kept with it, and go with it', () => {
  const recent = new RecentDocuments(storage())
  recent.opened(id(1), 'One', 'first words')
  recent.opened(id(1), 'One')
  expect(recent.all).toEqual([{ place: id(1), title: 'One', words: 'first words' }])
  recent.retitle(id(1), 'Uno', 'other words')
  expect(recent.all).toEqual([{ place: id(1), title: 'Uno', words: 'other words' }])
  recent.retitle(id(1), '', '')
  expect(recent.all).toEqual([{ place: id(1), title: '' }])
})
test('a damaged list is empty', () => {
  expect(new RecentDocuments(storage({ 'recent-documents': '{' })).all).toEqual([])
  expect(new RecentDocuments(storage({ 'recent-documents': '[{"place":"javascript:x","title":"x"}]' })).all).toEqual([])
})
