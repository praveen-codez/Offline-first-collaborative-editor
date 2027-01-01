// The cards shown in the text in place of clashed words, and the lock that keeps those words unchanged.
import { Compartment, EditorState, Facet, StateEffect, StateField, type Extension, type Text } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import { ySyncAnnotation } from 'y-codemirror.next'
import { choices, type Clash } from '../core/clashes.ts'
import { inkOf, make } from './dom.ts'
import { dropCards } from './motion.ts'
import { canSuggest, suggest } from './suggest.ts'

export type OnPick = (clash: Clash, text: string) => void

const GLOW = 1800 // ms that chosen words glow, a little longer than in styles/clash.css
const ROOM = 32 // letters that fit beside each other; with more, the cards lie below each other
const MOST_BESIDE = 3

export const setClashes = StateEffect.define<Clash[]>()
const endGlow = StateEffect.define<null>()
const visit = StateEffect.define<number>()

const pickHandler = Facet.define<OnPick | null, OnPick | null>({ combine: ([first]) => first ?? null })

const pickSlot = new Compartment()

/** What people think of the versions. Without it, clashes show none. */
export interface Opinions {
  supporters: (clash: Clash, text: string) => string[]
  prefer: ((clash: Clash, text: string) => void) | null // null: this person may not say
}
const opinionHandler = Facet.define<Opinions | null, Opinions | null>({ combine: ([first]) => first ?? null })
const opinionSlot = new Compartment()

/** The boxes change the next time clashes are set. */
export const setOpinions = (view: EditorView, opinions: Opinions | null): void =>
  view.dispatch({ effects: opinionSlot.reconfigure(opinionHandler.of(opinions)) })

/** Starts or stops offering choices. The boxes change the next time clashes are set. */
export const setPicker = (view: EditorView, onPick: OnPick | null): void =>
  view.dispatch({ effects: pickSlot.reconfigure(pickHandler.of(onPick)) })

/** Where an open clash is now, including text that has just taken its place. */
interface Place {
  clash: Clash
  from: number
  to: number
}
interface Shown {
  locked: { from: number; to: number }[]
  boxes: DecorationSet
  places: Place[]
  glowing: DecorationSet // words that were just chosen
  visited: number // where Previous and Next went last
}
const shown = StateField.define<Shown>({
  create: () => ({ locked: [], boxes: Decoration.none, places: [], glowing: Decoration.none, visited: -1 }),
  update(value, tr) {
    let now = value
    if (tr.docChanged) {
      const { changes } = tr
      now = {
        locked: value.locked
          .map(({ from, to }) => ({ from: changes.mapPos(from, 1), to: changes.mapPos(to, -1) }))
          .filter(({ from, to }) => from < to),
        boxes: value.boxes.map(changes),
        places: value.places.map(({ clash, from, to }) => ({ clash, from: changes.mapPos(from, -1), to: changes.mapPos(to, 1) })),
        glowing: value.glowing.map(changes),
        visited: value.visited < 0 ? -1 : changes.mapPos(value.visited, -1),
      }
    }
    for (const effect of tr.effects) {
      if (effect.is(setClashes)) now = show(effect.value, tr.startState.facet(pickHandler), tr.startState.facet(opinionHandler), now, tr.newDoc)
      else if (effect.is(endGlow)) now = { ...now, glowing: Decoration.none }
      else if (effect.is(visit)) now = { ...now, visited: effect.value }
    }
    return now
  },
  provide: (f) => [EditorView.decorations.from(f, ({ boxes }) => boxes), EditorView.decorations.from(f, ({ glowing }) => glowing)],
})
const lock = EditorState.changeFilter.of((tr) => {
  // Remote changes must always get through, or the editor stops matching the document.
  if (tr.annotation(ySyncAnnotation)) return true
  return tr.startState.field(shown).locked.flatMap(({ from, to }) => [from, to])
})
/** The glow is taken away again, or it would start over whenever the words are scrolled back into view. */
const glowTimer = EditorView.updateListener.of(({ view, state, startState }) => {
  if (state.field(shown).glowing.size <= startState.field(shown).glowing.size) return
  setTimeout(() => view.dom.isConnected && view.dispatch({ effects: endGlow.of(null) }), GLOW)
})

/** `onPick` is only given to people who may settle clashes. Everyone else sees the versions without buttons. */
export const clashBoxes = (onPick: OnPick | null): Extension => [pickSlot.of(pickHandler.of(onPick)), opinionSlot.of(opinionHandler.of(null)), shown, lock, glowTimer]

/** Where clashes are drawn now, including those with nothing left to choose. */
export const clashRanges = (state: EditorState): { from: number; to: number }[] => state.field(shown).places.map(({ from, to }) => ({ from, to }))

/** Where there are versions to choose from. */
export const openClashes = (state: EditorState): number[] => state.field(shown).places.filter(({ clash }) => !clash.duplicates).map(({ from }) => from)

/** Goes to the next clash, or the one before, and starts again at the other end. */
export function goToClash(view: EditorView, by: 1 | -1): void {
  const { places, visited } = view.state.field(shown)
  const open = places.filter(({ clash }) => !clash.duplicates).map(({ from }) => from).sort((x, y) => x - y)
  const to = by > 0 ? (open.find((from) => from > visited) ?? open[0]) : (open.findLast((from) => from < visited) ?? open.at(-1))
  if (to === undefined) return
  view.dispatch({ effects: [visit.of(to), EditorView.scrollIntoView(to, { y: 'center' })] })
  const boxes = [...view.dom.querySelectorAll<HTMLElement>('.clash')]
  const box = boxes.find((one) => view.posAtDOM(one) === to)
  for (const one of boxes) one.classList.toggle('here', one === box)
  box?.querySelector<HTMLElement>('button.version')?.focus({ preventScroll: true })
}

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

const touch = (x: { from: number; to: number }, y: { from: number; to: number }): boolean => x.from <= y.to && y.from <= x.to

function show(clashes: Clash[], onPick: OnPick | null, opinions: Opinions | null, before: Shown, doc: Text): Shown {
  const places = clashes.map((clash) => ({ clash, from: clash.visible.from, to: clash.visible.from + clash.visible.len }))
  const settled = before.places
    .filter((old) => !old.clash.duplicates && old.from < old.to && old.to <= doc.length && !places.some((place) => touch(old, place)))
    .map(({ clash, from, to }) => {
      const author = choices(clash).find(({ text }) => text === doc.sliceString(from, to))?.authors[0]
      return Decoration.mark({ class: author ? `chosen ${inkOf(author)}` : 'chosen' }).range(from, to)
    })
  const boxes = places.map((place) => {
    const { clash, from, to } = place
    const widget = new ClashBox(clash, onPick, opinions, !before.places.some((old) => touch(old, place)))
    return from < to ? Decoration.replace({ widget }).range(from, to) : Decoration.widget({ widget, side: 1 }).range(from)
  })
  return {
    locked: places.filter(({ from, to }) => from < to).map(({ from, to }) => ({ from, to })),
    boxes: Decoration.set(boxes, true),
    places,
    // Not around a new clash: its box would be drawn again when the glow ends, without what was typed in it.
    glowing: before.glowing.update({ add: settled, sort: true, filter: (from, to) => !places.some((place) => touch({ from, to }, place)) }),
    visited: before.visited,
  }
}

/** The clash each box shows now. A box outlives the widget that made it, so its buttons must look here. */
const showing = new WeakMap<HTMLElement, Clash>()

/** Names and text come from other people, so they are only ever set as plain text. */
class ClashBox extends WidgetType {
  private readonly clash: Clash
  private readonly onPick: OnPick | null
  private readonly key: string
  private readonly opinions: Opinions | null
  private readonly supporters: string[][] // of each version
  private fresh: boolean // not there a moment ago, so its cards come in one after the other

  constructor(clash: Clash, onPick: OnPick | null, opinions: Opinions | null, fresh: boolean) {
    super()
    this.clash = clash
    this.onPick = onPick
    this.opinions = opinions
    this.supporters = opinions && !clash.duplicates ? choices(clash).map(({ text }) => opinions.supporters(clash, text)) : []
    this.key = JSON.stringify([clash.versions, clash.duplicates, clash.before, !!onPick, !!opinions?.prefer, this.supporters])
    this.fresh = fresh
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
    this.fill(box, this.fresh)
    this.fresh = false // the same box may be drawn again when somebody scrolls back to it
    return box
  }

  /** When a version arrives or changes, only the versions are replaced, so a half typed answer and its cursor stay. */
  override updateDOM(box: HTMLElement, _view: EditorView, from: ClashBox): boolean {
    if (this.clash.duplicates || from.clash.duplicates || this.onPick !== from.onPick) return false
    this.fill(box, true)
    return true
  }

  /** Puts the versions in front of the last part of the box. Cards that were not there before may arrive with a movement. */
  private fill(box: HTMLElement, arrive: boolean): void {
    showing.set(box, this.clash)
    const options = choices(this.clash)
    const names = options.map(({ authors }) => authors.join(', '))
    const before = new Set<string | null>()
    let focused: string | null = null
    box.querySelector('.was')?.remove()
    let liked: string | null = null // the "I prefer this" button that had the focus
    const likings = box.querySelector<HTMLElement>('.likings')
    if (likings?.contains(document.activeElement)) liked = (document.activeElement as HTMLElement).dataset.text!
    likings?.remove()
    const lines: HTMLElement[] = [] // one under the cards for each version somebody may like, or does
    for (const old of box.querySelectorAll('.version')) {
      before.add(old.textContent)
      if (old === document.activeElement) focused = old.textContent
      old.remove()
    }
    const last = box.lastElementChild
    // Whoever chooses also sees what stood here before, and which words are new.
    const old = this.onPick ? this.clash.before : null
    if (old) {
      const was = make('span', 'was', 'Was ')
      was.append(make('del', '', old))
      box.insertBefore(was, last)
    }
    const letters = options.reduce((sum, { text }, i) => sum + Math.max(text.length, names[i]!.length), 0)
    box.classList.toggle('many', options.length > MOST_BESIDE || letters > ROOM || options.some(({ text }) => text.includes('\n')))
    box.setAttribute('aria-label', `Different versions from ${names.join(' and ')}`)
    let turn = 0
    options.forEach(({ text, authors }, i) => {
      const version = make(this.onPick ? 'button' : 'span', `version ${inkOf(authors[0]!)}`)
      const words = make('span', text ? 'words' : 'words none', text || '(deleted)')
      if (old && text) words.replaceChildren(...markNew(text, old))
      version.append(make('span', 'by', `${names[i]}: `), words)
      if (this.onPick) {
        version.setAttribute('type', 'button')
        version.setAttribute('aria-label', `Use ${names[i]}'s version: ${text || '(deleted)'}`)
        version.addEventListener('click', () => {
          dropCards([...box.querySelectorAll<HTMLElement>('.version')].filter((other) => other !== version))
          this.onPick?.(this.clash, text)
        })
      }
      if (arrive && !before.has(version.textContent)) {
        version.classList.add('arrives')
        version.style.setProperty('--turn', `${turn++}`)
      }
      box.insertBefore(version, last)
      if (focused === version.textContent) version.focus({ preventScroll: true })
      const liking = this.liking(text, names[i]!, this.supporters[i] ?? [])
      if (liking) lines.push(liking)
    })
    if (!lines.length) return
    const under = make('span', 'likings')
    under.append(...lines)
    box.append(under)
    if (liked !== null) [...under.querySelectorAll('button')].find((button) => button.dataset.text === liked)?.focus({ preventScroll: true })
  }

  private liking(text: string, whose: string, names: string[]): HTMLElement | null {
    const prefer = this.opinions?.prefer
    if (!prefer && !names.length) return null
    const line = make('span', 'liking')
    if (prefer) {
      const button = make('button', '', `I prefer ${whose}'s`)
      button.setAttribute('type', 'button')
      button.dataset.text = text
      button.setAttribute('aria-label', `I prefer the version: ${text || '(deleted)'}`)
      button.addEventListener('click', () => prefer(this.clash, text))
      line.append(button)
    }
    if (names.length) line.append(make('span', 'names', `${prefer ? '' : `${whose}'s is `}preferred by ${names.join(', ')}`))
    return line
  }

  private ownText(box: HTMLElement, onPick: OnPick): HTMLElement {
    const form = make('span', 'own')
    const input = document.createElement('input')
    input.placeholder = 'Write another'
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
    // Every version one after the other, in any browser. It is only put in the box, to be tidied and then used.
    const both = make('button', 'both', 'Keep both')
    both.setAttribute('type', 'button')
    both.addEventListener('click', () => {
      input.value = choices(showing.get(box)!).map(({ text }) => text.trim()).filter(Boolean).join(' ').replaceAll('\n', ' ')
      input.focus()
    })
    form.append(both)
    if (canSuggest()) {
      const ask = make('button', 'suggest', 'Suggest') as HTMLButtonElement
      ask.type = 'button'
      ask.title = 'Combine the versions, using the model on this device'
      ask.addEventListener('click', () => {
        ask.disabled = true
        ask.textContent = 'Thinking...'
        suggest(showing.get(box)!).then(
          (text) => {
            // It is only put in the box. "Use" is still the choice.
            input.value = text.replaceAll('\n', ' ')
            input.focus()
            ask.textContent = 'Suggest'
            ask.disabled = false
          },
          (error: unknown) => {
            console.error(error)
            ask.textContent = 'No suggestion'
          },
        )
      })
      form.append(ask)
    }
    return form
  }
}

const LETTER = /[\p{L}\p{N}\p{M}_'’]/u
/** A version with its new words marked. If nothing of the old text is left at either end, all of it is new, and marks would say nothing. */
function markNew(text: string, old: string): (string | HTMLElement)[] {
  const splitsWord = (words: string, at: number) => LETTER.test(words[at - 1] ?? '') && LETTER.test(words[at] ?? '')
  const most = Math.min(text.length, old.length)
  let start = 0
  while (start < most && text[start] === old[start]) start++
  while (start && (splitsWord(text, start) || splitsWord(old, start))) start--
  let end = 0
  while (end < most - start && text.at(-1 - end) === old.at(-1 - end)) end++
  while (end && (splitsWord(text, text.length - end) || splitsWord(old, old.length - end))) end--
  const added = text.slice(start, text.length - end)
  if (!added.trim() || !(text.slice(0, start) + text.slice(text.length - end)).trim()) return [text]
  return [text.slice(0, start), make('ins', '', added), text.slice(text.length - end)]
}
