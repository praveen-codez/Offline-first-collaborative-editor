// The opening page: recent documents, what the site does, and a real clash that a visitor can settle.
import * as Y from 'yjs'
import { MAIN, readPlace } from '../core/branches.ts'
import { createDoc, textOf } from '../core/doc.ts'
import { announceOwner, createOwnerKey } from '../core/owner.ts'
import { OwnerPolicy } from '../core/policy.ts'
import { NOTE, Recorder } from '../core/recorder.ts'
import { setClashes } from './clash-box.ts'
import { watchClashes } from './clashes.ts'
import { element, inkOf, make, setText, show } from './dom.ts'
import { createEditor, setEditable } from './editor.ts'
import { PresenceClient } from './presence.ts'
import type { RecentDocument, RecentDocuments } from './recent.ts'
import { REMOTE } from './sync.ts'

let page = 0 // changes when the page closes or the example starts again
let endExample = () => {}

/** Somebody who followed a link only needs a name, so sees nothing else. */
export function openHome(recent: RecentDocuments, linked: boolean): void {
  show('welcome')
  if (linked) return void (element('welcome').dataset.kind = 'linked')
  drawRecent(recent)
  void drawExample().catch(console.error)
}
/** Leaves nothing behind: the editor that opens next must be the only one on the page. */
export function closeHome(): void {
  page++
  endExample()
  show('welcome', false)
}
element('try-restart').addEventListener('click', () => void drawExample().catch(console.error))

function drawRecent(recent: RecentDocuments): void {
  const { all } = recent
  element('welcome').dataset.kind = all.length ? 'returning' : 'new'
  show('recent', all.length > 0)
  element('recent-list').replaceChildren(...all.map((one, i) => {
    const row = rowOf(one, () => {
      recent.forget(one.place)
      drawRecent(recent)
      const left = element('recent-list').querySelectorAll('button')
      ;(left[Math.min(i, left.length - 1)] ?? element('try-title')).focus()
    })
    row.style.setProperty('--turn', `${i}`)
    return row
  }))
}

/** Titles were written by other people, so they are only ever set as plain text. */
function rowOf({ place, title }: RecentDocument, remove: () => void): HTMLElement {
  const name = title || 'Untitled document'
  const row = make('li', inkOf(name))
  const link = make('a')
  link.setAttribute('href', `#${place}`)
  const initial = make('span', 'initial', [...name.replace(/[^\p{L}\p{N}]+/gu, '')][0]?.toUpperCase() ?? '?')
  initial.setAttribute('aria-hidden', 'true')
  const about = make('span', 'about')
  about.append(make('span', 'name', name))
  if (readPlace(place)?.branch !== MAIN) about.append(make('span', 'where', 'on a branch'))
  link.append(initial, about)
  const button = make('button', 'remove')
  button.setAttribute('type', 'button')
  button.setAttribute('aria-label', `Remove ${name} from this list`)
  button.addEventListener('click', remove)
  row.append(link, button)
  return row
}

const LINE = 'Start: 5 pm\nMeet at the old bridge.'

/** Asha and Ravi change the same word offline. It is the app's own clash: the same notes, finder, cards and signed pick. */
async function drawExample(): Promise<void> {
  const turn = ++page
  endExample()
  const owner = await createOwnerKey()
  if (turn !== page) return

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
      if (turn !== page) return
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
