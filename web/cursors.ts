// Draws other people in the text: their cursor and name, what they have selected, and the letters they are
// typing, which appear before they are sent. The letters are only a drawing until the real change arrives.
import { StateEffect, StateField, type Extension, type Range, type Text } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import type * as Y from 'yjs'
import { PICTURE } from '../core/format.ts'
import { drawPresence, startOfLetter } from '../core/presence.ts'
import { inkOf, make } from './dom.ts'
import type { PresenceClient } from './presence.ts'
import { REMOTE } from './sync.ts'

const setPeople = StateEffect.define<DecorationSet>()

const field = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setPeople)) return effect.value
    return value.map(tr.changes)
  },
  provide: (f) => EditorView.decorations.from(f),
})

export function cursors(doc: Y.Doc, presence: PresenceClient): Extension {
  const plugin = ViewPlugin.define((view) => {
    let frame = 0
    let open = true
    let visited = false // until this person clicks in the text, they have no cursor to show
    const draw = () => {
      if (open) view.dispatch({ effects: setPeople.of(drawAll(doc, presence, view.state.doc)) })
    }
    // Drawn at once when text arrives, or the letters would be there twice for a moment.
    const onUpdate = (_update: Uint8Array, origin: unknown) => {
      if (origin === REMOTE && presence.others.size) draw()
    }
    doc.on('update', onUpdate)
    presence.watch(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(draw)
    })
    return {
      update({ state, docChanged, selectionSet, focusChanged }: ViewUpdate) {
        visited ||= view.hasFocus
        const { anchor, head } = state.selection.main
        if (visited && (docChanged || selectionSet || focusChanged)) presence.select({ anchor, head })
      },
      destroy() {
        open = false
        doc.off('update', onUpdate)
        cancelAnimationFrame(frame)
      },
    }
  })
  return [field, plugin]
}

function drawAll(doc: Y.Doc, presence: PresenceClient, shown: Text): DecorationSet {
  const whole = (at: number): number => {
    if (at > shown.length) return at // the text is not here yet, and this is left out below
    const line = shown.lineAt(at)
    return line.from + startOfLetter(line.text, at - line.from)
  }
  const found: Range<Decoration>[] = []
  for (const person of presence.others.values()) {
    const ink = inkOf(person.name)
    const { head, selected, added, removed } = drawPresence(doc, person)
    if (selected) found.push(Decoration.mark({ class: `selected-by ${ink}` }).range(selected.from, selected.to))
    for (const { from, to } of removed) found.push(Decoration.mark({ class: `leaving ${ink}` }).range(from, to))
    const inLetters = added.some(({ caret }) => caret !== null)
    for (const { at, text, caret } of added) {
      const widget = new Letters(person.name, person.change, text.replaceAll(PICTURE, '▢'), caret)
      found.push(Decoration.widget({ widget, side: 1 }).range(whole(at)))
    }
    if (head !== null && !inLetters) {
      found.push(Decoration.widget({ widget: new Letters(person.name, person.change, '', 0), side: 1 }).range(whole(head)))
    }
  }
  return Decoration.set(found.filter(({ to }) => to <= shown.length), true)
}

/** Unsent letters, with the cursor among them if it is there. */
class Letters extends WidgetType {
  private readonly name: string
  private readonly change: number
  private readonly text: string
  private readonly caret: number | null

  constructor(name: string, change: number, text: string, caret: number | null) {
    super()
    this.name = name
    this.change = change
    this.text = text
    this.caret = caret
  }
  override eq(other: Letters): boolean {
    return other.name === this.name && other.change === this.change && other.text === this.text && other.caret === this.caret
  }
  override toDOM(): HTMLElement {
    const box = make('span', `arriving ${inkOf(this.name)}`)
    const { caret, text } = this
    if (caret === null) box.append(text)
    else {
      const mark = make('span', 'caret')
      mark.dataset.name = this.name // shown by the style sheet, so it is never part of the text
      mark.setAttribute('aria-hidden', 'true')
      box.append(text.slice(0, caret), mark, text.slice(caret))
    }
    return box
  }
}
