// A lesson of the tour: a real clash that the visitor settles.
import * as Y from 'yjs'
import { createDoc, textOf } from '../core/doc.ts'
import { announceOwner, createOwnerKey } from '../core/owner.ts'
import { OwnerPolicy } from '../core/policy.ts'
import { NOTE, Recorder } from '../core/recorder.ts'
import { setClashes } from './clash-box.ts'
import { watchClashes } from './clashes.ts'
import { element, setText, show } from './dom.ts'
import { createEditor, setEditable } from './editor.ts'
import { PresenceClient } from './presence.ts'
import { REMOTE } from './sync.ts'

let turn = 0 // changes when the example starts again
let endExample = () => {}

export function versionsLesson(): Promise<void> {
  element('try-restart').addEventListener('click', () => void drawExample().catch(console.error))
  return drawExample()
}

const LINE = 'Start: 5 pm\nMeet at the old bridge.'

/** Asha and Ravi change the same word offline. It is the app's own clash: the same notes, finder, cards and signed pick. */
async function drawExample(): Promise<void> {
  const now = ++turn
  endExample()
  const owner = await createOwnerKey()
  if (now !== turn) return

  const person = (author: string, copyOf?: Y.Doc) => {
    const doc = createDoc()
    if (copyOf) Y.applyUpdate(doc, Y.encodeStateAsUpdate(copyOf), REMOTE)
    return { doc, recorder: new Recorder(doc, { author, docId: owner.docId }) }
  }
  const { doc, recorder } = person('You')
  announceOwner(doc, owner, 'You', NOTE)
  textOf(doc).insert(0, LINE)
  recorder.closeNote()
  const offline = [['Asha', '6'], ['Ravi', '7']].map(([name, time]) => {
    const copy = person(name!, doc)
    copy.doc.transact(() => {
      textOf(copy.doc).delete(LINE.indexOf('5'), 1)
      textOf(copy.doc).insert(LINE.indexOf('5'), time!)
    })
    copy.recorder.closeNote()
    return copy.doc
  })
  for (const copy of offline) {
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(copy), REMOTE)
    copy.destroy()
  }

  const view = createEditor(element('try-page'), doc, { onPick: (clash, text) => void clashes.pick(clash, text).catch(console.error), presence: new PresenceClient(doc, 'You') })
  view.contentDOM.setAttribute('aria-label', 'Example')
  setEditable(view, false)
  const clashes = watchClashes({
    doc,
    recorder,
    policy: new OwnerPolicy(doc, owner.docId),
    signer: () => owner,
    onChange: (found) => {
      if (now !== turn) return
      view.dispatch({ effects: setClashes.of(found) })
      setText('try-result', found.length ? 'Choose a card, or write another answer.' : 'Settled. Everyone sees your choice, and the history still has both versions.')
      show('try-restart', !found.length)
    },
  })
  endExample = () => {
    endExample = () => {}
    view.destroy()
    doc.destroy()
    show('try-restart', false)
    setText('try-result', '')
  }
}
