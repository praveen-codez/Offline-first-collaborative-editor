// Merging without internet: a file of one copy, brought into another.
import { expect, test } from 'vitest'
import * as Y from 'yjs'
import { findClashes, choices } from '../core/clashes.ts'
import { createDoc, textOf } from '../core/doc.ts'
import { HANDED, lookAtHandover, readHandover, writeHandover } from '../core/handover.ts'
import { Recorder } from '../core/recorder.ts'

const DOC = 'a'.repeat(32)
const person = (author: string, from?: Y.Doc) => {
  const doc = createDoc()
  if (from) Y.applyUpdate(doc, Y.encodeStateAsUpdate(from), 'remote')
  const recorder = new Recorder(doc, { author, docId: DOC })
  return { doc, recorder, text: textOf(doc) }
}
/** Asha and Ravi change the same word, neither having seen the other. */
function apart() {
  const asha = person('Asha')
  asha.text.insert(0, 'boats: 5')
  asha.recorder.closeNote()
  const ravi = person('Ravi', asha.doc)
  for (const [who, number] of [[asha, '6'], [ravi, '7']] as const) {
    who.doc.transact(() => {
      who.text.delete(7, 1)
      who.text.insert(7, number)
    })
    who.recorder.closeNote()
  }
  return { asha, ravi }
}
const bring = (into: Y.Doc, from: Y.Doc) => Y.applyUpdate(into, readHandover(writeHandover(DOC, 'main', from)).state, HANDED)
const versions = (doc: Y.Doc) => findClashes(doc, () => false).map((clash) => choices(clash).map((v) => `${v.authors} ${v.text}`).sort())

test('files passed both ways leave both copies alike, with the same clash', () => {
  const { asha, ravi } = apart()
  bring(asha.doc, ravi.doc)
  bring(ravi.doc, asha.doc)
  expect(asha.text.toString()).toBe(ravi.text.toString())
  expect(versions(asha.doc)).toEqual(versions(ravi.doc))
  expect(versions(asha.doc)).toHaveLength(1)
})

test('what is brought in is not recorded as typed here', () => {
  const { asha, ravi } = apart()
  bring(asha.doc, ravi.doc)
  expect(asha.recorder.open).toBeNull()
})

test('a file brought in before adds nothing', () => {
  const { asha, ravi } = apart()
  const { state } = readHandover(writeHandover(DOC, 'main', ravi.doc))
  expect(lookAtHandover(asha.doc, state)).toEqual({ adds: true, picks: false })
  bring(asha.doc, ravi.doc)
  expect(lookAtHandover(asha.doc, state).adds).toBe(false)
})

test('a choice between versions is noticed until this copy has it', () => {
  const { asha, ravi } = apart()
  ravi.doc.getMap('notes').set('pick', { sig: 's' })
  const { state } = readHandover(writeHandover(DOC, 'main', ravi.doc))
  expect(lookAtHandover(asha.doc, state).picks).toBe(true)
  Y.applyUpdate(asha.doc, state)
  expect(lookAtHandover(asha.doc, state).picks).toBe(false)
})

test('the file says which document and branch it is of', () => {
  const { asha } = apart()
  const { docId, branch } = readHandover(writeHandover(DOC, 'main', asha.doc))
  expect([docId, branch]).toEqual([DOC, 'main'])
})

test('a file that is something else, cut short or newer is refused', () => {
  const file = writeHandover(DOC, 'main', apart().asha.doc)
  expect(() => readHandover(new TextEncoder().encode('just some text'))).toThrow('not a file')
  expect(() => readHandover(file.subarray(0, file.length - 3))).toThrow('damaged')
  const newer = new TextEncoder().encode('VARIORUM\n{"format":2}\n')
  expect(() => readHandover(newer)).toThrow('newer')
})
