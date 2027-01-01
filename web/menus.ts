// The menu bar under the title. It holds what the toolbar and the panels can do, by name and with its keys, the way
// text editors do. The entries are made each time a menu opens, so they always say what is possible now.
import { chooseFile, insertFile, openAsNew } from './open-file.ts'
import { openSearchPanel } from '@codemirror/search'
import type { EditorView } from '@codemirror/view'
import { ALIGNS, BLOCKS, FONTS, SIZES, type Align, type Font } from '../core/format.ts'
import { element, make } from './dom.ts'
import { areLinesNumbered, numberLines } from './editor.ts'
import { canInstall, install } from './install.ts'
import type { RecentDocuments } from './recent.ts'
import { clearFormatting, formatLines, formatText, indentLines, lookAt, toggleBlock, toggleScript, toggleText } from './rich.ts'
import { chooseTheme, chosenTheme, THEMES, type Theme } from './theme.ts'
import { DIALECTS } from '../core/writing.ts'
import type { WritingCheck } from './writing.ts'
import type { Toolbar } from './toolbar.ts'

interface Entry {
  label: string
  keys?: string // the shortcut, as shown
  act: () => void
  off?: boolean
  on?: boolean // for something that is either on or off
  more?: Entry[] // opens beside it
  face?: string // the font it is about
}
const LINE = null // between two groups of entries
type Menu = [name: string, entries: () => (Entry | null)[]]

export interface MenuOptions {
  view: EditorView
  tools: Toolbar
  recent: RecentDocuments
  place: string
  who: () => void
  replay: () => void
  contributions: () => void
  publish: () => void
  /** Merging without internet, as files. */
  handOver: () => void
  bringIn: () => void
  /** Only the owner publishes, and only main. */
  mayPublish: () => boolean
  /** The open branches, for the menu that goes to one of them. */
  branches: () => { name: string; isHere: boolean; people: string[]; go: () => void }[]
  mayBranch: () => boolean
  writing: () => WritingCheck
}

export function editorMenus({ view, tools, recent, place, who, replay, contributions, publish, mayPublish, handOver, bringIn, branches, mayBranch, writing }: MenuOptions): void {
  const press = (id: string) => () => element(id).click()
  /** Opens a folder at the side, or closes it. */
  const folder = (id: string, label: string): Entry => {
    const it = element<HTMLDetailsElement>(id)
    return { label, on: it.open, act: () => (it.open = !it.open) }
  }
  const locked = () => view.state.readOnly
  const line = (block: 'h1' | 'h2' | 'h3' | 'quote' | 'code' | 'bullet' | 'number' | 'check', keys?: string): Entry => ({
    label: BLOCKS[block], keys, off: locked(), on: lookAt(view).line.block === block, act: () => toggleBlock(view, block),
  })
  const text = (key: 'bold' | 'italic' | 'underline' | 'strike' | 'mono', label: string, keys?: string): Entry => ({
    label, keys, off: locked(), on: !!lookAt(view).text[key], act: () => toggleText(view, key),
  })

  const more = (label: string, entries: Entry[]): Entry => ({ label, off: locked(), more: entries, act: () => {} })
  const proofing = (): (Entry | null)[] => {
    const check = writing()
    if (!check.available) return []
    return [
      LINE,
      { label: 'Check spelling and grammar', on: check.on, act: check.toggle },
      { label: 'Next problem', keys: 'F7', off: !check.on, act: check.next },
      more('English', DIALECTS.map((one) => ({ label: one, on: check.english === one, act: () => check.setEnglish(one) }))),
      { label: 'Forget my added words', off: !check.hasWords, act: check.forgetWords },
    ]
  }

  menuBar(element('menus'), [
    ['File', () => [
      { label: 'New document', act: press('new-document') },
      { label: 'All documents', act: press('home') },
      { label: 'Open a file...', act: () => chooseFile((file) => void openAsNew(file, tools.onProblem)) },
      { label: 'Insert a file here...', off: locked(), act: () => chooseFile((file) => void insertFile(view, file, tools.onProblem)) },
      ...recent.all.filter((one) => one.place !== place).slice(0, 4).map(({ place: other, title }) => ({ label: `Open "${short(title || 'Untitled document')}"`, act: () => void (location.hash = other) })),
      LINE,
      { label: 'Save as a web page', act: tools.saveAsPage },
      { label: 'Save as a Word file', act: tools.saveAsWord },
      { label: 'Save as Markdown', act: tools.saveAsMarkdown },
      { label: 'Save as plain text', act: tools.saveAsText },
      { label: 'Hand over my changes...', act: handOver },
      { label: 'Bring in changes...', off: locked(), act: bringIn },
      { label: 'Print or save as PDF', keys: 'Ctrl+P', act: tools.print },
      LINE,
      { label: 'Copy link', act: press('copy-link') },
      { label: 'People and roles', act: press('people-open') },
      ...(mayPublish() ? [{ label: 'Publish to the web...', act: publish }] : []),
    ]],
    ['Edit', () => [
      { label: 'Undo', keys: 'Ctrl+Z', off: locked() || !tools.canUndo(), act: tools.undo },
      { label: 'Redo', keys: 'Ctrl+Y', off: locked() || !tools.canRedo(), act: tools.redo },
      LINE,
      { label: 'Select everything', keys: 'Ctrl+A', act: () => view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } }) },
      { label: 'Find and replace', keys: 'Ctrl+F', act: () => void openSearchPanel(view) },
      LINE,
      { label: 'Who wrote this?', act: who },
      ...proofing(),
    ]],
    ['Insert', () => [
      { label: 'Picture', off: locked(), act: tools.addPicture },
      { label: 'Link', keys: 'Ctrl+K', off: locked(), act: tools.editLink },
      { label: 'Dividing line', off: locked(), act: () => toggleBlock(view, 'divider') },
      LINE,
      line('bullet', 'Ctrl+Shift+8'),
      line('number', 'Ctrl+Shift+7'),
      line('check', 'Ctrl+Shift+9'),
    ]],
    ['Format', () => [
      text('bold', 'Bold', 'Ctrl+B'),
      text('italic', 'Italic', 'Ctrl+I'),
      text('underline', 'Underline', 'Ctrl+U'),
      text('strike', 'Strikethrough', 'Ctrl+Shift+X'),
      { label: 'Superscript', off: locked(), on: lookAt(view).text.script === 'super', act: () => toggleScript(view, 'super') },
      { label: 'Subscript', off: locked(), on: lookAt(view).text.script === 'sub', act: () => toggleScript(view, 'sub') },
      LINE,
      more('Font', [
        { label: 'Standard', on: !lookAt(view).text.font, act: () => formatText(view, { font: null }) },
        ...(Object.entries(FONTS) as [Font, { name: string; css: string }][]).map(([font, { name, css }]) => ({ label: name, face: css, on: lookAt(view).text.font === font, act: () => formatText(view, { font }) })),
      ]),
      more('Text size', [
        { label: 'Standard', on: !lookAt(view).text.size, act: () => formatText(view, { size: null }) },
        ...SIZES.map((size) => ({ label: String(size), on: lookAt(view).text.size === size, act: () => formatText(view, { size }) })),
      ]),
      { label: 'Text colour', off: locked(), act: tools.textColour },
      { label: 'Highlight', off: locked(), act: tools.highlight },
      LINE,
      line('h1', 'Ctrl+Alt+1'),
      line('h2', 'Ctrl+Alt+2'),
      line('h3', 'Ctrl+Alt+3'),
      line('quote'),
      line('code'),
      LINE,
      more('Line up', (Object.entries(ALIGNS) as [Align, string][]).map(([align, label]) => ({
        label, on: (lookAt(view).line.align ?? 'left') === align, act: () => formatLines(view, { align: align === 'left' ? null : align }),
      }))),
      { label: 'More indent', keys: 'Tab', off: locked(), act: () => indentLines(view, 1) },
      { label: 'Less indent', keys: 'Shift+Tab', off: locked(), act: () => indentLines(view, -1) },
      LINE,
      { label: 'Clear formatting', off: locked(), act: () => clearFormatting(view) },
    ]],
    ['Branch', () => [
      { label: 'Map of the branches', act: press('branches-open') },
      { label: 'Start a branch', off: !mayBranch(), act: () => (press('branches-open')(), element('branch-name').focus()) },
      LINE,
      ...branches().map(({ name, isHere, people, go }) => ({ label: `Go to ${short(name)}`, on: isHere, off: isHere, keys: people.length ? short(people.join(', ')) : undefined, act: go })),
    ]],
    ['View', () => [
      ...(element('review').hidden ? [] : [folder('review', 'Review')]),
      folder('commits', 'Commits'),
      folder('history', 'History'),
      { label: 'Replay', act: replay },
      { label: 'Contributions', act: contributions },
      LINE,
      { label: 'Line numbers', on: areLinesNumbered(view), act: () => numberLines(view, !areLinesNumbered(view)) },
      LINE,
      ...(Object.entries(THEMES) as [Theme, string][]).map(([theme, label]) => ({
        label: theme === 'system' ? 'Colours: same as the device' : `Colours: ${label.toLowerCase()}`, on: chosenTheme() === theme, act: () => chooseTheme(theme),
      })),
    ]],
    ['Help', () => [
      { label: 'Take the tour', act: () => element('app').querySelector<HTMLElement>('.tour-open')!.click() },
      { label: 'Keyboard shortcuts', act: () => element<HTMLDialogElement>('keys-window').showModal() },
      { label: 'Where your text is saved', keys: 'Ctrl+S', act: press('saved') },
      ...(canInstall() ? [{ label: 'Install as an app', act: install }] : []),
    ]],
  ], () => view.focus())
  shortcuts()
  // The browser would save or print this page with its buttons. Everything is saved already, so Ctrl+S shows where.
  addEventListener('keydown', (event) => {
    const act = !event.altKey && !event.shiftKey && (event.ctrlKey || event.metaKey) && { s: () => element('saved-menu').showPopover(), p: tools.print }[event.key.toLowerCase()]
    if (!act || element('editor').hidden) return
    event.preventDefault()
    act()
  })
}
const short = (title: string): string => ([...title].length > 28 ? `${[...title].slice(0, 27).join('')}…` : title)

/** `done` runs after an entry was used, unless that opened something with a focus of its own. */
function menuBar(bar: HTMLElement, menus: Menu[], done: () => void): void {
  const buttons: HTMLElement[] = []
  const isOpen = () => buttons.findIndex((button) => button.getAttribute('aria-expanded') === 'true')
  menus.forEach(([name, entries], i) => {
    const button = make('button', '', name) as HTMLButtonElement
    button.type = 'button'
    button.id = `menu-${name}`
    button.setAttribute('role', 'menuitem')
    button.setAttribute('aria-haspopup', 'menu')
    button.setAttribute('aria-expanded', 'false')
    button.tabIndex = i ? -1 : 0 // Tab goes to the bar once, and arrows move in it
    const popup = make('div', 'menu')
    popup.popover = 'auto'
    popup.tabIndex = -1
    popup.setAttribute('role', 'menu')
    popup.setAttribute('aria-labelledby', button.id)
    button.popoverTargetElement = popup

    popup.addEventListener('beforetoggle', (event) => {
      const opens = (event as ToggleEvent).newState === 'open'
      button.setAttribute('aria-expanded', String(opens))
      if (!opens) return
      popup.replaceChildren(...entries().map(rowOf))
      ;[...popup.children].forEach((row, turn) => (row as HTMLElement).style.setProperty('--turn', `${turn}`))
      placeUnder(button, popup, 'left')
    })
    popup.addEventListener('toggle', (event) => {
      if ((event as ToggleEvent).newState === 'open' && !popup.contains(document.activeElement)) popup.focus({ preventScroll: true })
    })
    popup.addEventListener('keydown', (event) => {
      const rows = [...popup.querySelectorAll<HTMLElement>(':scope > button:not(:disabled), .with-more > button:not(:disabled)')]
      const at = rows.indexOf(document.activeElement as HTMLElement)
      const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[event.key]
      if (to !== undefined) rows.at(to % rows.length)?.focus()
      else if (event.key === 'ArrowRight') openMenu(i + 1)
      else if (event.key === 'ArrowLeft') openMenu(i - 1)
      else if (event.key === 'Tab') return popup.hidePopover()
      else return
      event.preventDefault()
    })
    button.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') openMenu(i)
      else if (event.key === 'ArrowRight') reach(i + 1).focus()
      else if (event.key === 'ArrowLeft') reach(i - 1).focus()
      else return
      event.preventDefault()
    })
    // Once one is open, pointing at another opens that.
    button.addEventListener('pointerenter', () => isOpen() >= 0 && isOpen() !== i && popup.showPopover())
    buttons.push(button)
    bar.append(button, popup)

    function rowOf(entry: Entry | null): HTMLElement {
      if (!entry) return make('hr')
      const row = make('button', '', '') as HTMLButtonElement
      row.type = 'button'
      row.disabled = !!entry.off
      row.tabIndex = -1
      row.setAttribute('role', entry.on === undefined ? 'menuitem' : 'menuitemcheckbox')
      if (entry.on !== undefined) row.setAttribute('aria-checked', String(entry.on))
      const label = make('span', '', entry.label)
      if (entry.face) label.style.fontFamily = entry.face
      row.append(label)
      if (entry.keys) row.append(make('kbd', '', entry.keys))
      if (entry.more) {
        const side = sideMenu(row, entry.more.map(rowOf))
        const holder = make('div', 'with-more')
        holder.append(row, side)
        // Not at once: the entry may only have bounced from under the pointer, as the menu opens with a spring.
        let leaving: ReturnType<typeof setTimeout> | undefined
        holder.addEventListener('pointerleave', () => {
          clearTimeout(leaving)
          leaving = setTimeout(() => holder.matches(':hover') || side.hidePopover(), 300)
        })
        return holder
      }
      row.addEventListener('click', () => {
        popup.hidePopover()
        done()
        entry.act()
      })
      return row
    }
  })
  const reach = (i: number) => {
    const button = buttons.at(i % buttons.length)!
    for (const other of buttons) other.tabIndex = other === button ? 0 : -1
    return button
  }
  function openMenu(i: number): void {
    const button = reach(i)
    button.focus()
    const popup = (button as HTMLButtonElement).popoverTargetElement as HTMLElement
    popup.showPopover()
    popup.querySelector<HTMLElement>('button:not(:disabled)')?.focus()
  }
}

/** A menu beside an entry of another one. It opens under the pointer, with a click, or with the arrow to the right. */
function sideMenu(row: HTMLElement, entries: HTMLElement[]): HTMLElement {
  const side = make('div', 'menu side-menu')
  side.popover = 'auto' // inside the other menu, so that one stays open
  side.setAttribute('role', 'menu')
  side.setAttribute('aria-label', row.textContent!)
  side.append(...entries)
  row.setAttribute('aria-haspopup', 'menu')
  row.setAttribute('aria-expanded', 'false')
  const open = () => {
    if (side.matches(':popover-open') || (row as HTMLButtonElement).disabled) return
    for (const other of row.closest('.menu')!.querySelectorAll<HTMLElement>('.side-menu:popover-open')) other.hidePopover()
    side.showPopover()
    // By offsets, which say where things end up while both menus are still moving.
    const menu = row.closest<HTMLElement>('.menu')!
    let top = menu.offsetTop + menu.clientTop - menu.scrollTop
    for (let part: HTMLElement = row; part !== menu; part = part.offsetParent as HTMLElement) top += part.offsetTop
    const start = menu.offsetLeft + menu.clientLeft
    const left = start + row.offsetWidth + side.offsetWidth > innerWidth ? start - side.offsetWidth : start + row.offsetWidth
    side.style.inset = `${Math.max(8, Math.min(top - 6, innerHeight - side.offsetHeight - 8))}px auto auto ${left}px`
  }
  side.addEventListener('beforetoggle', (event) => row.setAttribute('aria-expanded', String((event as ToggleEvent).newState === 'open')))
  row.addEventListener('pointerenter', open)
  row.addEventListener('click', open)
  row.addEventListener('keydown', (event) => {
    if (!['ArrowRight', 'Enter', ' '].includes(event.key)) return
    event.preventDefault()
    event.stopPropagation() // to the right lies this menu, not the next one of the bar
    open()
    side.querySelector<HTMLElement>('button')?.focus()
  })
  side.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') return
    event.stopPropagation()
    const rows = [...side.querySelectorAll<HTMLElement>('button')]
    const at = rows.indexOf(document.activeElement as HTMLElement)
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key]
    if (to !== undefined) rows.at(to % rows.length)?.focus()
    else if (event.key === 'ArrowLeft') (side.hidePopover(), row.focus())
    else return
    event.preventDefault()
  })
  return side
}

/** Puts a popup under its button in the bar at the top. By offsets, as the bar may still be sliding in. */
export function placeUnder(button: HTMLElement, popup: HTMLElement, side: 'left' | 'right'): void {
  const top = element('top').getBoundingClientRect().top + button.offsetTop + button.offsetHeight + 6
  const wide = document.documentElement.clientWidth
  popup.style.inset = side === 'left' ? `${top}px auto auto ${Math.min(button.offsetLeft, wide - 300)}px` : `${top}px ${wide - button.offsetLeft - button.offsetWidth}px auto auto`
}

const KEYS: [what: string, keys: string][] = [
  ['Undo', 'Ctrl+Z'], ['Redo', 'Ctrl+Y'], ['Find and replace', 'Ctrl+F'], ['Print or save as PDF', 'Ctrl+P'], ['See where your text is saved', 'Ctrl+S'], ['Bold', 'Ctrl+B'], ['Italic', 'Ctrl+I'], ['Underline', 'Ctrl+U'],
  ['Strikethrough', 'Ctrl+Shift+X'], ['Link', 'Ctrl+K'], ['Headings', 'Ctrl+Alt+1, 2 or 3'], ['Numbered list', 'Ctrl+Shift+7'],
  ['Bulleted list', 'Ctrl+Shift+8'], ['Checklist', 'Ctrl+Shift+9'], ['Indent in a list', 'Tab, or Shift+Tab'], ['Next spelling or grammar problem', 'F7'],
  ['Heading while typing', '# and a space'], ['List while typing', '- and a space'],
]
function shortcuts(): void {
  const window = element<HTMLDialogElement>('keys-window')
  element('keys-list').replaceChildren(...KEYS.map(([what, keys]) => {
    const row = make('div')
    row.append(make('dt', '', what), make('dd', '', ''))
    row.lastElementChild!.append(make('kbd', '', keys))
    return row
  }))
  element('keys-close').addEventListener('click', () => window.close())
  window.addEventListener('click', (event) => event.target === window && window.close())
}
