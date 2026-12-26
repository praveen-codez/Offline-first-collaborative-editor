// CodeMirror wired to the shared text, with clashed words boxed and locked.
import { EditorState } from '@codemirror/state'
import { keymap } from '@codemirror/view'
import { EditorView, minimalSetup } from 'codemirror'
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next'
import type * as Y from 'yjs'
import { textOf } from '../core/doc.ts'
import { clashBoxes, type OnPick } from './clash-box.ts'

export function createEditor(parent: HTMLElement, doc: Y.Doc, onPick: OnPick | null): EditorView {
  const text = textOf(doc)
  return new EditorView({
    parent,
    state: EditorState.create({
      doc: text.toString(),
      extensions: [
        keymap.of(yUndoManagerKeymap), // first, so undo only affects this person's own edits
        minimalSetup,
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ 'aria-label': 'Document text' }),
        clashBoxes(onPick),
        yCollab(text, null),
      ],
    }),
  })
}
