// Proof of ownership, grants for co-owners, and spotting changes that add nothing.
import { expect, test } from 'vitest'
import * as Y from 'yjs'
import { addsAnything, holdsPick } from '../core/changes.ts'
import { createDoc, notesOf, textOf } from '../core/doc.ts'
import { checkClaim, checkGrant, createKey, createOwnerKey, signClaim, signGrant, type Signer } from '../core/owner.ts'
import { OwnerPolicy } from '../core/policy.ts'
import { Recorder } from '../core/recorder.ts'

test('an account proves it holds the owner key, for itself and this room only', async () => {
  const [owner, room, other] = [await createOwnerKey(), await createKey(), await createOwnerKey()]
  const claim = { pub: owner.pub, ...(await signClaim(owner, 'm', room.pub)) }
  expect(await checkClaim(owner.docId, 'm', room.pub, claim)).toBe(true)
  expect(await checkClaim(owner.docId, 'g', room.pub, claim)).toBe(false)
  expect(await checkClaim(owner.docId, 'm', other.pub, claim)).toBe(false)
  expect(await checkClaim(owner.docId, 'm', room.pub, { pub: other.pub, ...(await signClaim(other, 'm', room.pub)) })).toBe(false)
  expect(await checkClaim(owner.docId, 'm', room.pub, { ...claim, pub: '%' })).toBe(false)
})

test('a granted device can settle a clash, and a forged grant cannot', async () => {
  const [owner, room, device, thief] = [await createOwnerKey(), await createKey(), await createKey(), await createKey()]
  const { docId } = owner
  const { roomSig } = await signClaim(owner, 'm', room.pub)
  const grant = await signGrant(room, owner.pub, roomSig, docId, device.pub, 'm')
  expect(await checkGrant(docId, device.pub, grant)).toBe(true)

  /** Whether a pick by this signer closes the clash between 6 and 7. */
  const settles = async (signer: Signer): Promise<boolean> => {
    const start = createDoc()
    const first = new Recorder(start, { author: 'Owner', docId })
    textOf(start).insert(0, 'boats: 5')
    first.closeNote()
    const base = Y.encodeStateAsUpdate(start)
    const doc = createDoc()
    Y.applyUpdate(doc, base)
    const recorder = new Recorder(doc, { author: 'Meera', docId })
    for (const [author, digit] of [['Asha', '6'], ['Ravi', '7']] as const) {
      const own = createDoc()
      Y.applyUpdate(own, base)
      const theirs = new Recorder(own, { author, docId })
      textOf(own).delete(7, 1)
      textOf(own).insert(7, digit)
      theirs.closeNote()
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(own))
    }
    const policy = new OwnerPolicy(doc, docId)
    expect((await policy.clashes()).length).toBe(1)
    await recorder.pick(async () => (await policy.clashes())[0], '6', signer)
    expect([...notesOf(doc).values()].filter((note) => note.sig).length).toBe(1)
    const change = Y.decodeUpdate(Y.encodeStateAsUpdate(doc))
    expect([holdsPick(change, false), holdsPick(change, true)]).toEqual([!!signer.grant, true])
    expect(holdsPick(Y.decodeUpdate(base), true)).toBe(false)
    return (await policy.clashes()).length === 0
  }
  expect(await settles(owner)).toBe(true)
  expect(await settles({ ...device, docId, grant })).toBe(true)
  expect(await settles({ ...thief, docId, grant })).toBe(false) // someone else's grant
  expect(await settles({ ...device, docId })).toBe(false) // no grant
  const forged = await signGrant(thief, owner.pub, roomSig, docId, thief.pub, 'm')
  expect(await settles({ ...thief, docId, grant: forged })).toBe(false) // a room the owner never signed for
  expect(await settles({ ...thief, docId, grant: { ...forged, owner: thief.pub } })).toBe(false)
  expect(await settles({ ...device, docId, grant: { ...grant, user: 'g' } })).toBe(false)
})

test('a change adds something only if it holds unknown text, notes or deletions', () => {
  const doc = createDoc()
  textOf(doc).insert(0, 'five boats')
  const copy = createDoc()
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc))
  const adds = (from: Y.Doc) => addsAnything(doc, Y.decodeUpdate(Y.encodeStateAsUpdate(from, Y.encodeStateVector(doc))))
  expect(adds(copy)).toBe(false)
  expect(adds(createDoc())).toBe(false)
  textOf(copy).delete(2, 3)
  expect(adds(copy)).toBe(true)
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(copy))
  expect(adds(copy)).toBe(false)
  notesOf(copy).set('x', {} as never)
  expect(adds(copy)).toBe(true)
})
