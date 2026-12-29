// Draws changes in the text itself: green for what was added, red and struck through for what was removed.
import { StateEffect, StateField, type Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import type { Part, ReviewItem } from '../core/review.ts'
import { inkOf, make } from './dom.ts'
import { shown } from './history.ts'

const LONGEST = 160 // letters of removed text shown in place; the panel has more

const setMarks = StateEffect.define<DecorationSet>()
const field = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setMarks)) return effect.value
    return value.map(tr.changes)
  },
  provide: (f) => EditorView.decorations.from(f),
})

/** Shows these changes and no others. They must be of the text as the editor has it now. */
export function showMarks(view: EditorView, items: ReviewItem[]): void {
  const effects: StateEffect<unknown>[] = [setMarks.of(Decoration.set(items.flatMap(marksOf), true))]
  if (!view.state.field(field, false)) {
    if (!items.length) return
    view.dispatch({ effects: StateEffect.appendConfig.of(field) })
  }
  view.dispatch({ effects })
}

function marksOf({ author, parts }: ReviewItem): Range<Decoration>[] {
  const marks = [Decoration.widget({ widget: new Name(author), side: -2 }).range(parts[0]!.from)]
  for (const { kind, text, from, to } of parts) {
    marks.push(kind === 'added' ? Decoration.mark({ class: 'was-added' }).range(from, to) : Decoration.widget({ widget: new Gone(author, text), side: -1 }).range(from))
  }
  return marks
}

/** Text of a change, short enough to read at a glance. A removed line break is worth seeing, but must not break the line. */
export function brief({ kind, text }: Pick<Part, 'kind' | 'text'>, longest: number): string {
  const words = shown(text)
  const cut = words.length > longest ? `${words.slice(0, longest).replace(/[\ud800-\udbff]$/, '')}…` : words
  return kind === 'removed' ? cut.replaceAll('\n', '↵') : cut
}

/** The name comes from the style sheet, so it is never part of the text. */
class Name extends WidgetType {
  private readonly author: string
  constructor(author: string) {
    super()
    this.author = author
  }
  override eq(other: Name): boolean {
    return other.author === this.author
  }
  override toDOM(): HTMLElement {
    const tag = make('span', `changed-by ${inkOf(this.author)}`)
    tag.dataset.name = this.author
    tag.setAttribute('aria-hidden', 'true')
    return tag
  }
}

class Gone extends WidgetType {
  private readonly author: string
  private readonly text: string
  constructor(author: string, text: string) {
    super()
    this.author = author
    this.text = text
  }
  override eq(other: Gone): boolean {
    return other.author === this.author && other.text === this.text
  }
  override toDOM(): HTMLElement {
    const gone = make('del', 'was-removed', brief({ kind: 'removed', text: this.text }, LONGEST))
    gone.title = `Removed by ${this.author}`
    return gone
  }
}
