// Tells people what became of their own words: small messages in a corner, until they are closed.
import type * as Y from 'yjs'
import { notesOf, type Note } from '../core/doc.ts'
import { newsFor, type News } from '../core/news.ts'
import type { OwnerPolicy } from '../core/policy.ts'
import { element, inkOf, make } from './dom.ts'
import { brief } from './marks.ts'
import { REMOTE } from './sync.ts'
import { HANDED } from '../core/handover.ts'

const MOST = 3
const LONGEST = 80

/** Puts a message with the others. */
export function say(ink: string, first: string, more: string): void {
  const line = make('p')
  line.append(make('strong', '', first), more)
  post(boxOf(ink, line))
}
function post(message: HTMLElement): void {
  const box = element('news')
  box.append(message)
  while (box.childElementCount > MOST) box.firstElementChild!.remove()
}

/** `loaded` says whether the document was here before, so that a first visit does not tell old stories. */
export function watchNews(me: string, doc: Y.Doc, policy: OwnerPolicy, loaded: () => boolean): void {
  const known = notesOf(doc).size > 0
  notesOf(doc).observe((event) => {
    const { origin } = event.transaction
    if (!(origin === HANDED || (origin === REMOTE && (known || loaded())))) return
    const arrived = [...event.keysChanged].map((key) => notesOf(doc).get(key)).filter((note) => note !== undefined)
    if (arrived.some((note) => note.sig || note.undid)) void tell(arrived).catch(console.error)
  })
  async function tell(notes: Note[]): Promise<void> {
    const settles = await policy.validPicks()
    for (const note of notes) {
      const news = newsFor(me, doc, note, settles(note))
      if (news) post(message(news))
    }
  }
}

function message({ by, kind, gone, now }: News): HTMLElement {
  const line = make('p')
  const mine = make('del', '', brief({ kind: 'removed', text: gone }, LONGEST))
  const theirs = make('ins', '', brief({ kind: 'removed', text: now }, LONGEST))
  line.append(make('strong', '', by))
  if (kind === 'undid') {
    if (gone && now) line.append(' undid your change. ', mine, ' is ', theirs, ' again.')
    else if (gone) line.append(' took out ', mine, ', which you had added.')
    else line.append(' put back ', theirs, ', which you had removed.')
  } else if (gone === now) line.append(' chose your version: ', theirs)
  else if (now) line.append(' chose ', theirs, ' where you had written ', mine)
  else line.append(' chose to leave out ', mine)
  return boxOf(`${inkOf(by)} ${kind}`, line)
}

function boxOf(look: string, line: HTMLElement): HTMLElement {
  const box = make('div', look)
  const close = make('button', '', 'OK')
  close.setAttribute('type', 'button')
  close.addEventListener('click', () => box.remove())
  box.append(line, close)
  return box
}
