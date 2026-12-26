// The owner's part of the page: creating a document's key, backing it up, and restoring it on another device.
import { createOwnerKey, exportOwner, importOwner } from '../core/owner.ts'
import { ownerKeys, type KeptOwner } from './store.ts'

/** Starts a new document, owned by this device. The key is stored first: without it nobody can settle clashes. */
export async function createDocument(): Promise<string> {
  const owner = await createOwnerKey()
  await ownerKeys.put({ ...owner, backedUp: false })
  return owner.docId
}

/** Saves the key as a file. */
export async function backUp(owner: KeptOwner): Promise<void> {
  const url = URL.createObjectURL(new Blob([await exportOwner(owner)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `owner-key-${owner.docId.slice(0, 8)}.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  await ownerKeys.put({ ...owner, backedUp: true })
}

/** Makes this device an owner's device too. False if the file is not the key of this document. */
export async function restore(file: File, docId: string): Promise<boolean> {
  if (file.size > 10_000) return false // a real backup is under 1 KB
  const owner = await importOwner(await file.text(), docId)
  if (!owner) return false
  await ownerKeys.put({ ...owner, backedUp: true })
  return true
}
