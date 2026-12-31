// "Who wrote this?": the authors of the selected words, what stood there before, and who settled it.
import type { EditorView } from '@codemirror/view'
import type * as Y from 'yjs'
import { PICTURE } from '../core/format.ts'
import type { OwnerPolicy } from '../core/policy.ts'
import { originOf, traceOf } from '../core/trace.ts'
import { element, inkOf, make } from './dom.ts'

export function whoWindow(view: EditorView, doc: Y.Doc, policy: OwnerPolicy): () => void {
  const dialog = element<HTMLDialogElement>('who-window')
  element('who-close').addEventListener('click', () => dialog.close())
  const words = (text: string) => `"${text.replaceAll(PICTURE, '(picture)').replaceAll('\n', '↵')}"`

  const open = async () => {
    const settles = await policy.validPicks()
    let { from, to } = view.state.selection.main
    if (from === to) {
      // Nothing selected: the word at the cursor.
      const word = view.state.wordAt(from)
      if (word) ({ from, to } = word)
    }
    const { written, earlier, settled } = originOf(traceOf(doc), from, to, settles)
    const rows = written.map(({ author, text }) => {
      const row = make('li')
      row.append(make('strong', inkOf(author), author), ` wrote ${words(text)}`)
      return row
    })
    for (const { author, by, text } of earlier) {
      const row = make('li')
      row.append('Before: ', make('del', '', words(text)), ' by ', make('strong', inkOf(author), author), ', removed by ', make('strong', inkOf(by), by))
      rows.push(row)
    }
    for (const name of settled) {
      const row = make('li')
      row.append(make('strong', inkOf(name), name), ' settled a clash here')
      rows.push(row)
    }
    if (!rows.length) rows.push(make('li', '', 'Select some words first.'))
    element('who-list').replaceChildren(...rows)
    dialog.showModal()
  }
  return () => void open().catch(console.error)
}
