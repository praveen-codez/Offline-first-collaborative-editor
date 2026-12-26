import { expect, test } from 'vitest'
import { createOwnerKey, docIdOf, exportOwner, importOwner } from '../core/owner.ts'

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
