import { expect, test } from 'vitest'
import * as Y from 'yjs'
import { createDoc, notesOf, textOf, typedText } from '../core/doc.ts'
import { Recorder, type NoteStorage } from '../core/recorder.ts'

function memoryStorage(): NoteStorage {
  const items = new Map<string, string>()
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  }
}
const setUp = (storage: NoteStorage | null = null, doc = createDoc()) => {
  const recorder = new Recorder(doc, { author: 'Asha', docId: 'd', storage })
  return { doc, recorder, text: textOf(doc), notes: () => [...notesOf(doc).values()] }
}
const copyOf = (doc: Y.Doc) => {
  const copy = createDoc()
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc), 'remote')
  return copy
}

test('edits collect in one note until it closes', () => {
  const { doc, recorder, text, notes } = setUp()
  text.insert(0, 'There are 5')
  text.delete(10, 1)
  text.insert(10, '6')
  expect(notes()).toHaveLength(0)
  recorder.closeNote()
  expect(notes()).toHaveLength(1)
  expect(notes()[0]).toMatchObject({ author: 'Asha', n: 0, from: 0, to: 12, dels: [[doc.clientID, 10, 1]], online: false })
  expect(typedText(doc, notes()[0]!)).toBe('There are 56')
})
test('a transaction that changes nothing leaves no note', () => {
  const { doc, recorder, notes } = setUp()
  doc.transact(() => {})
  expect(recorder.open).toBeNull()
  recorder.closeNote()
  expect(notes()).toHaveLength(0)
})
test('remote changes are not recorded, but later notes say they were seen', () => {
  const asha = setUp()
  asha.text.insert(0, 'a')
  asha.recorder.closeNote()
  const ravi = setUp()
  Y.applyUpdate(ravi.doc, Y.encodeStateAsUpdate(asha.doc), 'remote')
  expect(ravi.recorder.open).toBeNull()
  ravi.text.insert(1, 'b')
  ravi.recorder.closeNote()
  expect(ravi.notes().find((n) => n.client === ravi.doc.clientID)?.seen).toEqual({ [asha.doc.clientID]: 1 })
})
test('the online state is the one when the note opened', () => {
  const { recorder, text, notes } = setUp()
  recorder.isOnline = () => true
  text.insert(0, 'a')
  recorder.isOnline = () => false
  recorder.closeNote()
  expect(notes()[0]!.online).toBe(true)
})
test('a note left open by a crash is finished under its old client ID', () => {
  const storage = memoryStorage()
  const before = setUp(storage)
  before.text.insert(0, 'abc')
  before.text.delete(0, 1)
  const after = setUp(storage, copyOf(before.doc))
  expect(after.recorder.recover()).toBe(true)
  expect(after.notes()).toHaveLength(1)
  expect(after.notes()[0]).toMatchObject({ client: before.doc.clientID, n: 0, from: 0, to: 3, dels: [[before.doc.clientID, 0, 1]] })
  expect(after.recorder.recover()).toBe(false)
})
test('a closed note is recovered if the document was saved without it', () => {
  const storage = memoryStorage()
  const before = setUp(storage)
  before.text.insert(0, 'abc')
  const saved = copyOf(before.doc) // the page dies before the note itself is saved
  before.recorder.closeNote()
  const after = setUp(storage, saved)
  expect(after.recorder.recover()).toBe(true)
  expect(after.notes()).toEqual(before.notes())
  // It must also survive dying again straight away.
  const again = setUp(storage, copyOf(before.doc))
  expect(again.recorder.recover()).toBe(false)
  expect(again.notes()).toEqual(before.notes())
})
test('an open note is recovered after one that only deleted', () => {
  const storage = memoryStorage()
  const before = setUp(storage)
  before.text.insert(0, 'abc')
  before.recorder.closeNote()
  before.text.delete(0, 1)
  before.recorder.closeNote()
  before.text.delete(0, 1) // starts at the same character number as the note before it
  const after = setUp(storage, copyOf(before.doc))
  expect(after.recorder.recover()).toBe(true)
  expect(after.notes()).toHaveLength(3)
})
test('recovery ignores typing and deleting that were never saved', () => {
  const storage = memoryStorage()
  const before = setUp(storage)
  before.text.insert(0, 'abc')
  before.recorder.closeNote()
  const saved = copyOf(before.doc)
  before.text.delete(0, 1)
  before.text.insert(0, 'lost')
  const after = setUp(storage, saved)
  expect(after.recorder.recover()).toBe(false)
  expect(after.notes()).toHaveLength(1)
})
