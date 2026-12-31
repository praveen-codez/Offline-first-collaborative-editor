// Contributions and opinions on clashes.
import { expect, test } from 'vitest'
import * as Y from 'yjs'
import { findClashes, choices } from '../core/clashes.ts'
import { createDoc, textOf } from '../core/doc.ts'
import { prefer, supportersOf } from '../core/opinions.ts'
import { Recorder } from '../core/recorder.ts'
import { contributionsOf, traceOf } from '../core/trace.ts'

const person = (author: string, from?: Y.Doc) => {
  const doc = createDoc()
  if (from) Y.applyUpdate(doc, Y.encodeStateAsUpdate(from), 'remote')
  const recorder = new Recorder(doc, { author, docId: 'd' })
  return { doc, recorder, text: textOf(doc) }
}

test('words written, kept and removed are counted for each person', () => {
  const asha = person('Asha')
  asha.text.insert(0, 'one two three')
  asha.recorder.closeNote()
  const ravi = person('Ravi', asha.doc)
  ravi.text.delete(4, 4)
  ravi.text.insert(ravi.text.length, ' four')
  ravi.recorder.closeNote()
  expect(contributionsOf(traceOf(ravi.doc))).toEqual([
    { author: 'Asha', written: 3, kept: 2, removed: 0 },
    { author: 'Ravi', written: 1, kept: 1, removed: 1 },
  ])
})

test('an opinion is kept for the exact versions, can be changed and taken back, and is no edit', () => {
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
  Y.applyUpdate(asha.doc, Y.encodeStateAsUpdate(ravi.doc), 'remote')
  const clash = findClashes(asha.doc, () => false)[0]!
  const [one, other] = choices(clash).map((version) => version.text)

  prefer(asha.doc, 'Asha', clash, one!)
  expect(asha.recorder.open).toBeNull()
  expect(supportersOf(asha.doc, clash, one!)).toEqual(['Asha'])
  prefer(asha.doc, 'Asha', clash, other!)
  expect([supportersOf(asha.doc, clash, one!), supportersOf(asha.doc, clash, other!)]).toEqual([[], ['Asha']])
  const changed = { ...clash, versions: clash.versions.map((version) => ({ ...version, text: `${version.text}!` })) }
  expect(supportersOf(asha.doc, changed, `${other}!`)).toEqual([])
  prefer(asha.doc, 'Asha', clash, other!)
  expect(supportersOf(asha.doc, clash, other!)).toEqual([])
})
