// Draws what the writing check found: a line under the words, and a card with the corrections.
import { Prec, StateEffect, StateField, type ChangeDesc, type EditorState, type Extension } from '@codemirror/state'
import { Decoration, EditorView, keymap, showTooltip, type DecorationSet, type Tooltip } from '@codemirror/view'
import { isSpelling, type Finding, type Suggestion } from '../core/writing.ts'
import { clashRanges, setClashes } from './clash-box.ts'
import { make } from './dom.ts'

export interface CardActions {
  apply: (finding: Finding, suggestion: Suggestion) => void
  ignore: (finding: Finding) => void
  add: (finding: Finding) => void
}

const setProblems = StateEffect.define<Finding[]>()
const setCard = StateEffect.define<{ at: Finding; focus: boolean } | null>()

interface Marks {
  problems: Finding[]
  card: Finding | null
  focus: boolean // the card was asked for with the keyboard, so its first button gets it
  lines: DecorationSet
  tip: Tooltip | null // kept while the card is the same, or it would be drawn again
}
const same = (x: Finding, y: Finding) => x.from === y.from && x.to === y.to && x.text === y.text && x.message === y.message
const moved = (finding: Finding, changes: ChangeDesc): Finding[] =>
  changes.touchesRange(finding.from, finding.to) ? [] : [{ ...finding, from: changes.mapPos(finding.from), to: changes.mapPos(finding.to) }]

const underline = (problems: Finding[]): DecorationSet =>
  Decoration.set(problems.map(({ from, to, kind }) => Decoration.mark({ class: isSpelling(kind) ? 'wrong-spelling' : 'wrong-grammar' }).range(from, to)), true)

function field(actions: CardActions) {
  return StateField.define<Marks>({
    create: () => ({ problems: [], card: null, focus: false, lines: Decoration.none, tip: null }),
    update(value, tr) {
      let { problems, card, focus } = value
      if (tr.docChanged) {
        problems = problems.flatMap((one) => moved(one, tr.changes))
        card = card && (moved(card, tr.changes)[0] ?? null)
      } else if (tr.selection) card = null
      for (const effect of tr.effects) {
        if (effect.is(setProblems)) {
          problems = effect.value.filter(({ from, to }) => from < to && to <= tr.state.doc.length)
          card = card && (problems.find((one) => same(one, card!)) ?? null)
        } else if (effect.is(setCard)) [card, focus] = effect.value ? [effect.value.at, effect.value.focus] : [null, false]
        else if (effect.is(setClashes)) {
          // At once, and not at the next look: a mark beside a new box would draw the box again.
          const clashes = clashRanges(tr.state)
          problems = problems.filter(({ from, to }) => !clashes.some((clash) => from <= clash.to && clash.from <= to))
          card = card && (problems.includes(card) ? card : null)
        }
      }
      const lines = problems === value.problems ? value.lines : underline(problems)
      const kept = card && value.card && same(card, value.card)
      const tip = !card ? null : kept && value.tip ? value.tip : tooltip(card, focus, actions)
      return { problems, card, focus, lines, tip }
    },
    provide: (f) => [EditorView.decorations.from(f, ({ lines }) => lines), showTooltip.from(f, ({ tip }) => tip)],
  })
}

const close = (view: EditorView): void => {
  view.dispatch({ effects: setCard.of(null) })
  view.focus()
}

function tooltip(finding: Finding, focus: boolean, actions: CardActions): Tooltip {
  return {
    pos: finding.from,
    end: finding.to,
    create(view) {
      const card = make('div', 'writing-card')
      card.setAttribute('role', 'dialog')
      card.setAttribute('aria-label', `Correction for ${finding.text}`)
      // The engine writes words between backticks.
      card.append(make('p', '', finding.message.replaceAll('`', '"')))
      const button = (label: string, className: string, act: () => void) => {
        const one = make('button', className, label) as HTMLButtonElement
        one.type = 'button'
        one.addEventListener('click', () => {
          act()
          view.focus()
        })
        return one
      }
      const fixes = make('div', 'writing-fixes')
      for (const suggestion of finding.suggestions.slice(0, 3)) {
        const label = suggestion.kind === 'remove' ? 'Remove' : suggestion.kind === 'after' ? `Add "${suggestion.text}"` : suggestion.text
        fixes.append(button(label, fixes.childElementCount ? '' : 'main', () => actions.apply(finding, suggestion)))
      }
      const rest = make('div', 'writing-rest')
      rest.append(button('Ignore', '', () => actions.ignore(finding)))
      if (isSpelling(finding.kind)) rest.append(button('Add to dictionary', '', () => actions.add(finding)))
      card.append(fixes, rest)
      card.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        close(view)
      })
      return { dom: card, mount: () => focus && card.querySelector('button')?.focus() }
    },
  }
}

export interface WritingMarks {
  extension: Extension
  show: (view: EditorView, problems: Finding[]) => void
  count: (state: EditorState) => number
  /** Goes to the next one after the cursor, or after the open card, and starts again at the top. */
  next: (view: EditorView) => boolean
}

export function writingMarks(actions: CardActions): WritingMarks {
  const marks = field(actions)
  const next = (view: EditorView): boolean => {
    const value = view.state.field(marks, false)
    if (!value?.problems.length) return false
    const sorted = [...value.problems].sort((x, y) => x.from - y.from)
    const at = value.card ? value.card.from + 1 : view.state.selection.main.head
    const found = sorted.find(({ from }) => from >= at) ?? sorted[0]!
    view.dispatch({ selection: { anchor: found.from }, scrollIntoView: true })
    view.dispatch({ effects: setCard.of({ at: found, focus: true }) })
    return true
  }
  return {
    extension: [
      marks,
      Prec.high(keymap.of([{ key: 'F7', run: next }, { key: 'Escape', run: (view) => !!view.state.field(marks).card && (close(view), true) }])),
      EditorView.domEventHandlers({
        click(event, view) {
          if (!(event.target as HTMLElement).closest?.('.wrong-spelling, .wrong-grammar') || !view.state.selection.main.empty) return false
          const at = view.posAtCoords({ x: event.clientX, y: event.clientY })
          const found = at === null ? undefined : view.state.field(marks).problems.find(({ from, to }) => from <= at && at <= to)
          if (found) view.dispatch({ effects: setCard.of({ at: found, focus: false }) })
          return false
        },
      }),
    ],
    show: (view, problems) => view.dispatch({ effects: setProblems.of(problems) }),
    count: (state) => state.field(marks, false)?.problems.length ?? 0,
    next,
  }
}
