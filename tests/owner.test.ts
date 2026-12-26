import { expect, test } from 'vitest'
import { createDoc, metaOf, notesOf, textOf } from '../core/doc.ts'
import { announceOwner, createOwnerKey, docIdOf, exportOwner, importOwner, ownerName } from '../core/owner.ts'
import { NOTE, Recorder } from '../core/recorder.ts'

test('a backup restores a key that works for its document only', async () => {
  const owner = await createOwnerKey()
  expect(owner.docId).toMatch(/^[0-9a-f]{32}$/)
  expect(await docIdOf(owner.pub)).toBe(owner.docId)
  const backup = await exportOwner(owner)
  expect((await importOwner(backup, owner.docId))?.pub).toBe(owner.pub)
  const other = await createOwnerKey()
  expect(await importOwner(backup, other.docId)).toBeNull()
  // Right document, but someone else's private key.
  const mixed = JSON.stringify({ ...JSON.parse(backup), priv: JSON.parse(await exportOwner(other)).priv })
  expect(await importOwner(mixed, owner.docId)).toBeNull()
  for (const bad of ['', 'null', '{}', '[]', backup.slice(0, 80)]) expect(await importOwner(bad, owner.docId)).toBeNull()
})

test('a document names its owner, and only the real one', async () => {
  const [owner, other] = [await createOwnerKey(), await createOwnerKey()]
  const doc = createDoc()
  expect(await ownerName(doc, owner.docId)).toBeNull()
  const recorder = new Recorder(doc, { author: 'Asha', docId: owner.docId })
  announceOwner(doc, owner, 'Asha', NOTE)
  expect(await ownerName(doc, owner.docId)).toBe('Asha')
  // It is not an edit, and must not disturb the notes of real ones.
  expect(recorder.open).toBeNull()
  textOf(doc).insert(0, 'hi')
  recorder.closeNote()
  expect([...notesOf(doc).values()].map((note) => note.to - note.from)).toEqual([2])
  metaOf(doc).set('owner', { pub: other.pub, name: 'Mallory' })
  expect(await ownerName(doc, owner.docId)).toBeNull()
  metaOf(doc).set('owner', { pub: '%', name: 'broken' })
  expect(await ownerName(doc, owner.docId)).toBeNull()
})
