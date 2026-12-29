// The box shown in the text in place of clashed words, and the lock that keeps those words unchanged.
import { Compartment, EditorState, Facet, StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import { ySyncAnnotation } from 'y-codemirror.next'
import { choices, type Clash } from '../core/clashes.ts'
import { inkOf, make } from './dom.ts'

export type OnPick = (clash: Clash, text: string) => void

export const setClashes = StateEffect.define<Clash[]>()

const pickHandler = Facet.define<OnPick | null, OnPick | null>({ combine: ([first]) => first ?? null })

const pickSlot = new Compartment()

/** Starts or stops offering choices. The boxes change the next time clashes are set. */
export const setPicker = (view: EditorView, onPick: OnPick | null): void =>
  view.dispatch({ effects: pickSlot.reconfigure(pickHandler.of(onPick)) })

interface Shown {
  locked: { from: number; to: number }[]
  boxes: DecorationSet
}
const shown = StateField.define<Shown>({
  create: () => ({ locked: [], boxes: Decoration.none }),
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setClashes)) return show(effect.value, tr.startState.facet(pickHandler))
    if (!tr.docChanged) return value
    const locked = value.locked
      .map(({ from, to }) => ({ from: tr.changes.mapPos(from, 1), to: tr.changes.mapPos(to, -1) }))
      .filter(({ from, to }) => from < to)
    return { locked, boxes: value.boxes.map(tr.changes) }
  },
  provide: (f) => EditorView.decorations.from(f, ({ boxes }) => boxes),
})
const lock = EditorState.changeFilter.of((tr) => {
  // Remote changes must always get through, or the editor stops matching the document.
  if (tr.annotation(ySyncAnnotation)) return true
  return tr.startState.field(shown).locked.flatMap(({ from, to }) => [from, to])
})

/** `onPick` is only given to people who may settle clashes. Everyone else sees the versions without buttons. */
export const clashBoxes = (onPick: OnPick | null): Extension => [pickSlot.of(pickHandler.of(onPick)), shown, lock]

/** A range without the parts that are locked by an open clash. */
export function unlockedParts(state: EditorState, from: number, to: number): { from: number; to: number }[] {
  const parts: { from: number; to: number }[] = []
  let start = from
  for (const locked of state.field(shown).locked) {
    if (locked.to <= start || locked.from >= to) continue
    if (locked.from > start) parts.push({ from: start, to: locked.from })
    start = locked.to
  }
  if (start < to) parts.push({ from: start, to })
  return parts
}

function show(clashes: Clash[], onPick: OnPick | null): Shown {
  const boxes = clashes.map((clash) => {
    const { from, len } = clash.visible
    const widget = new ClashBox(clash, onPick)
    return len ? Decoration.replace({ widget }).range(from, from + len) : Decoration.widget({ widget, side: 1 }).range(from)
  })
  const locked = clashes
    .filter(({ visible }) => visible.len)
    .map(({ visible }) => ({ from: visible.from, to: visible.from + visible.len }))
  return { locked, boxes: Decoration.set(boxes, true) }
}

/** The clash each box shows now. A box outlives the widget that made it, so its buttons must look here. */
const showing = new WeakMap<HTMLElement, Clash>()

/** Names and text come from other people, so they are only ever set as plain text. */
class ClashBox extends WidgetType {
  private readonly clash: Clash
  private readonly onPick: OnPick | null
  private readonly key: string

  constructor(clash: Clash, onPick: OnPick | null) {
    super()
    this.clash = clash
    this.onPick = onPick
    this.key = JSON.stringify([clash.versions, clash.duplicates, !!onPick])
  }
  /** Keeps the box, and anything half typed in it, while the clash is the same. */
  override eq(other: ClashBox): boolean {
    return other.key === this.key
  }
  override ignoreEvent(): boolean {
    return true
  }

  override toDOM(): HTMLElement {
    if (this.clash.duplicates) {
      const options = choices(this.clash)
      const same = make('span', 'agreed', options[0]!.text)
      same.title = `${options[0]!.authors.join(', ')} made the same change`
      return same
    }

    const box = make('span', 'clash')
    box.setAttribute('role', 'group')
    box.append(this.onPick ? this.ownText(box, this.onPick) : make('span', 'waiting', 'Waiting for the owner'))
    this.fill(box)
    return box
  }

  /** When a version arrives or changes, only the versions are replaced, so a half typed answer and its cursor stay. */
  override updateDOM(box: HTMLElement, _view: EditorView, from: ClashBox): boolean {
    if (this.clash.duplicates || from.clash.duplicates || this.onPick !== from.onPick) return false
    this.fill(box)
    return true
  }

  /** Puts the versions in front of the last part of the box. */
  private fill(box: HTMLElement): void {
    showing.set(box, this.clash)
    const options = choices(this.clash)
    const names = options.map(({ authors }) => authors.join(', '))
    for (const old of box.querySelectorAll('.version')) old.remove()
    const last = box.lastElementChild
    box.setAttribute('aria-label', `Different versions from ${names.join(' and ')}`)
    options.forEach(({ text, authors }, i) => {
      const version = make(this.onPick ? 'button' : 'span', `version ${inkOf(authors[0]!)}`)
      version.append(make('span', 'by', `${names[i]}: `), make('span', text ? 'words' : 'words none', text || '(deleted)'))
      if (this.onPick) {
        version.setAttribute('type', 'button')
        version.setAttribute('aria-label', `Use ${names[i]}'s version: ${text || '(deleted)'}`)
        version.addEventListener('click', () => this.onPick?.(this.clash, text))
      }
      box.insertBefore(version, last)
    })
  }

  private ownText(box: HTMLElement, onPick: OnPick): HTMLElement {
    const form = make('span', 'own')
    const input = document.createElement('input')
    input.placeholder = 'Or type your own'
    input.setAttribute('aria-label', 'Your own version')
    const use = make('button', 'use', 'Use')
    use.setAttribute('type', 'button')
    const submit = () => {
      if (input.value) onPick(showing.get(box)!, input.value)
      else input.focus()
    }
    use.addEventListener('click', submit)
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) submit()
    })
    form.append(input, use)
    return form
  }
}
