// "Contributions": how much each person wrote, kept and removed, for a teacher or a team to print.
import type * as Y from 'yjs'
import { toPage } from '../core/export.ts'
import { titleOf } from '../core/title.ts'
import { contributionsOf, traceOf } from '../core/trace.ts'
import { textOf } from '../core/doc.ts'
import { element, inkOf, make, show } from './dom.ts'
import { print } from './toolbar.ts'

const NOTE_BELOW = 'Words are counted from the history. Pasted text counts for whoever pasted it, choosing between versions counts for whoever chose, and names are not verified.'

export function contributionsWindow(doc: Y.Doc): () => void {
  const dialog = element<HTMLDialogElement>('contributions-window')
  element('contributions-close').addEventListener('click', () => dialog.close())
  element('contributions-note').textContent = NOTE_BELOW
  let lines: string[] = []
  element('contributions-print').addEventListener('click', () => {
    const title = `Contributions: ${titleOf(textOf(doc).toString()) || 'Untitled document'}`
    const text = [title, '', ...lines, '', NOTE_BELOW].join('\n')
    print(toPage([{ from: 0, to: text.length, text, attributes: {} }], title))
  })
  return () => {
    const rows = contributionsOf(traceOf(doc))
    lines = rows.map(({ author, written, kept, removed }) => `${author}: ${written} written, ${kept} still in the text, ${removed} removed`)
    element('contributions-rows').replaceChildren(...rows.map(({ author, written, kept, removed }) => {
      const row = make('tr')
      const name = make('th', inkOf(author), author)
      name.setAttribute('scope', 'row')
      row.append(name, make('td', '', `${written}`), make('td', '', `${kept}`), make('td', '', `${removed}`))
      return row
    }))
    show('contributions-print', rows.length > 0)
    dialog.showModal()
  }
}
