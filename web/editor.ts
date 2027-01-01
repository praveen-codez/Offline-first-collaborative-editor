// CodeMirror wired to the shared text, with formatting, other people's cursors, and clashed words boxed and locked.
import { defaultKeymap } from '@codemirror/commands'
import { search, searchKeymap } from '@codemirror/search'
import { Compartment, EditorState, Prec, type Extension } from '@codemirror/state'
import { drawSelection, EditorView, highlightSpecialChars, keymap, lineNumbers } from '@codemirror/view'
import { yCollab, ySync, yUndoManagerKeymap } from 'y-codemirror.next'
import * as Y from 'yjs'
import { textOf } from '../core/doc.ts'
import { runsOf } from '../core/format.ts'
import { clashBoxes, type OnPick } from './clash-box.ts'
import { clipboard } from './clipboard.ts'
import { cursors } from './cursors.ts'
import type { PresenceClient } from './presence.ts'
import { backspace, enter, lookAt, quickStarts, richState, richText, tab, toggleBlock, toggleText, useUndo } from './rich.ts'
import { localStore } from './store.ts'
import { createToolbar, type Toolbar } from './toolbar.ts'

const editing = new Compartment()
const editable = (on: boolean): Extension =>
  on ? [] : [EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.contentAttributes.of({ tabindex: '0', 'aria-readonly': 'true' })]

/** Lets the person type, or only read, select and copy. */
export const setEditable = (view: EditorView, on: boolean): void => {
  if (view.state.readOnly === on) view.dispatch({ effects: editing.reconfigure(editable(on)) })
}

const spelling = new Compartment()
const browserSpelling = (on: boolean): Extension => EditorView.contentAttributes.of({ spellcheck: String(on) })
/** The browser's own spell checker. It steps back while ours is on. */
export const setBrowserSpelling = (view: EditorView, on: boolean): void => view.dispatch({ effects: spelling.reconfigure(browserSpelling(on)) })

const NUMBERS = 'line-numbers'
const numbers = new Compartment()
export const areLinesNumbered = (view: EditorView): boolean => (numbers.get(view.state) as Extension[]).length > 0
/** Numbers the lines, or stops. This device remembers it. */
export function numberLines(view: EditorView, on: boolean): void {
  view.dispatch({ effects: numbers.reconfigure(on ? [lineNumbers()] : []) })
  if (on) localStore.setItem(NUMBERS, 'yes')
  else localStore.removeItem(NUMBERS)
}

export interface EditorOptions {
  onPick: OnPick | null
  presence: PresenceClient
  onToolbar?: (view: EditorView, tools: Toolbar) => void // only the page of a document has a toolbar
}

export function createEditor(parent: HTMLElement, doc: Y.Doc, { onPick, presence, onToolbar }: EditorOptions): EditorView {
  const text = textOf(doc)
  const undo = new Y.UndoManager(text)
  let tools: Toolbar | undefined
  const style = (block: Parameters<typeof toggleBlock>[1]) => (view: EditorView) => toggleBlock(view, block)
  const keys = keymap.of([
    { key: 'Enter', run: enter },
    { key: 'Backspace', run: backspace },
    { key: 'Tab', run: tab(1), shift: tab(-1) },
    { key: 'Mod-b', run: (view) => toggleText(view, 'bold') },
    { key: 'Mod-i', run: (view) => toggleText(view, 'italic') },
    { key: 'Mod-u', run: (view) => toggleText(view, 'underline') },
    { key: 'Mod-Shift-x', run: (view) => toggleText(view, 'strike') },
    { key: 'Mod-k', run: ({ state }) => (state.readOnly || tools?.editLink(), !!tools) },
    { key: 'Mod-Alt-1', run: style('h1') },
    { key: 'Mod-Alt-2', run: style('h2') },
    { key: 'Mod-Alt-3', run: style('h3') },
    { key: 'Mod-Shift-7', run: style('number') },
    { key: 'Mod-Shift-8', run: style('bullet') },
    { key: 'Mod-Shift-9', run: style('check') },
  ])
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: runsOf(text).map((run) => run.text).join(''),
      extensions: [
        // First, so undo only affects this person's own edits. It writes to the document itself, so it has to be
        // stopped here for people who may only read.
        keymap.of(yUndoManagerKeymap.map((key) => ({ ...key, run: (view) => view.state.readOnly || key.run!(view) }))),
        editing.of([]),
        numbers.of(onToolbar && localStore.getItem(NUMBERS) ? [lineNumbers()] : []),
        Prec.high(keys),
        quickStarts,
        keymap.of([...searchKeymap, ...defaultKeymap]),
        search({ top: true }),
        // The usual list, without the character that stands for a picture.
        highlightSpecialChars({ specialChars: /[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u00ad\u061c\u200b\u200e\u200f\u2028\u2029\u202d\u202e\u2066\u2067\u2069\ufeff]/g }),
        drawSelection(),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ 'aria-label': 'Document text' }),
        spelling.of(browserSpelling(true)),
        clashBoxes(onPick),
        richState,
        // Our own binding takes the place of ySync, as it also has to carry formatting.
        (yCollab(text, null, { undoManager: undo }) as Extension[]).map((part) => (part === ySync ? richText : part)),
        cursors(doc, presence), // after the binding, so the shared text is up to date first
        clipboard(doc, (problem) => tools?.onProblem(problem)),
        EditorView.domEventHandlers({ click: openLink }),
        EditorView.updateListener.of(() => tools?.update()),
      ],
    }),
  })
  useUndo(view, undo)
  if (onToolbar) {
    tools = createToolbar(view, doc, undo)
    tools.update()
    onToolbar(view, tools)
  }
  return view
}

/** Ctrl or Cmd and a click opens a link. An ordinary click has to place the cursor. */
function openLink(event: MouseEvent, view: EditorView): boolean {
  if (!(event.ctrlKey || event.metaKey) && !view.state.readOnly) return false
  const link = (event.target as HTMLElement).closest?.('.f-link') && lookAt(view).text.link
  if (!link) return false
  window.open(link, '_blank', 'noopener,noreferrer')
  return true
}
