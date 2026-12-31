// The formatting toolbar, and one panel under it for links, colours, pictures and saving a copy.
import { openSearchPanel } from '@codemirror/search'
import type { EditorView } from '@codemirror/view'
import * as Y from 'yjs'
import { textOf } from '../core/doc.ts'
import { DOCX, toDocx } from '../core/docx.ts'
import { toMarkdown, toPage, toPlainText } from '../core/export.ts'
import { ALIGNS, BLOCKS, FONTS, runsOf, safeLink, SIZES, type Align, type Block } from '../core/format.ts'
import { titleOf } from '../core/title.ts'
import { element, make, setText } from './dom.ts'
import { addPicture } from './pictures.ts'
import { changePicture, clearFormatting, formatLines, formatText, indentLines, lookAt, selectWholeLink, toggleBlock, toggleScript, toggleText, type Look } from './rich.ts'

const COLORS = ['#b0201f', '#a34700', '#5c5200', '#0b6b3a', '#006a78', '#1f3fa8', '#7325a8', '#a81668', '#5a6473']
const HIGHLIGHTS = ['#ffe58a', '#ffd0b0', '#ffc9d6', '#e3d0ff', '#cfe0ff', '#bfeef0', '#cdf0c8', '#dfe3e8']

const ICONS = {
  undo: 'M8 5 4 9l4 4M4.5 9H12a4 4 0 0 1 0 8H9',
  redo: 'm12 5 4 4-4 4M15.500 9H8a4 4 0 0 0 0 8h3',
  bullet: 'M8 5h9M8 10h9M8 15h9M3.500 5h.01M3.500 10h.01M3.500 15h.01',
  number: 'M9 5h8M9 10h8M9 15h8M3 4l1.500-1v5M3 12.500c0-1.500 3-1.500 3 0 0 1-3 2.500-3 3.500h3',
  check: 'M10 5h7M10 14h7M2.500 5 4 6.500 7 3M2.500 14 4 15.500 7 12',
  outdent: 'M9 5h8M9 10h8M9 15h8M6 7l-3 3 3 3',
  indent: 'M9 5h8M9 10h8M9 15h8M3 7l3 3-3 3',
  link: 'M8.500 11.500a3 3 0 0 0 4.200 0l2.800-2.800a3 3 0 0 0-4.200-4.200L10 5.800M11.500 8.500a3 3 0 0 0-4.200 0l-2.800 2.800a3 3 0 0 0 4.200 4.200L10 14.200',
  picture: 'M3 4h14v12H3zM3 13l4-4 4 4 2-2 4 4M13 7.500h.01',
  divider: 'M3 10h14',
  find: 'M9 3.500a5.500 5.500 0 1 0 0 11 5.500 5.500 0 0 0 0-11zM13 13l4 4',
  clear: 'M5 4h10M10 4 8 12M4 17h6M13 12l4 4M17 12l-4 4',
  save: 'M10 3v9M6.500 9l3.500 3.500L13.500 9M4 16h12',
}

/** What the menu bar can ask of the toolbar. */
export interface Toolbar {
  update: () => void
  onProblem: (text: string) => void
  editLink: () => void
  textColour: () => void
  highlight: () => void
  addPicture: () => void
  undo: () => void
  redo: () => void
  canUndo: () => boolean
  canRedo: () => boolean
  saveAsPage: () => void
  saveAsMarkdown: () => void
  saveAsText: () => void
  saveAsWord: () => void
  print: () => void
}

export function createToolbar(view: EditorView, doc: Y.Doc, undo: Y.UndoManager): Toolbar {
  const bar = element('tools')
  const panel = element('tool-panel')
  const states: ((look: Look) => void)[] = []
  let shown = ''
  /** The panels that hang under a tool, how wide they are in rem, and the tool. Others are a strip above the page. */
  const DROPS: Record<string, [tool: string, wide: number]> = { link: ['Link', 25], color: ['Text colour', 17], highlight: ['Highlight', 17], save: ['Save a copy', 20] }

  const button = (name: string, act: () => void, face: Node, isOn?: (look: Look) => boolean): HTMLButtonElement => {
    const made = document.createElement('button')
    made.type = 'button'
    made.title = name
    made.setAttribute('aria-label', name.replace(/ \(.*/, ''))
    made.append(face)
    made.addEventListener('mousedown', (event) => event.preventDefault()) // keeps the selection in the text
    made.addEventListener('click', act)
    if (isOn) states.push((look) => made.setAttribute('aria-pressed', String(isOn(look))))
    return made
  }
  const icon = (name: keyof typeof ICONS): SVGElement => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', '0 0 20 20')
    svg.setAttribute('aria-hidden', 'true')
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('d', ICONS[name])
    svg.append(path)
    return svg
  }
  const choice = (name: string, looks: string, options: [value: string, label: string][], act: (value: string) => void, now: (look: Look) => string) => {
    const select = document.createElement('select')
    select.className = looks
    select.setAttribute('aria-label', name)
    select.title = name
    for (const [value, label] of options) select.append(new Option(label, value))
    if (looks === 'fonts') for (const option of select.options) if (option.value) option.style.fontFamily = FONTS[option.value as keyof typeof FONTS].css
    // Closing the list gives the keyboard back to the drop-down. The next letter would then choose again, such as "N" for
    // Narrow, so it goes on to the text at once. Also after the same choice as before, which changes nothing.
    let chosen = false
    const backToText = () => {
      chosen = true
      view.focus()
      setTimeout(() => {
        if (chosen) view.focus()
        chosen = false
      })
    }
    select.addEventListener('change', () => {
      act(select.value)
      backToText()
    })
    select.addEventListener('focus', () => chosen && view.focus())
    select.addEventListener('click', ({ target }) => target instanceof Element && target.closest('option') && backToText())
    select.addEventListener('keydown', ({ key, target }) => key === 'Enter' && target instanceof HTMLOptionElement && backToText())
    states.push((look) => (select.value = now(look)))
    return select
  }
  const group = (...parts: HTMLElement[]) => {
    const box = make('div', 'group')
    box.append(...parts)
    return box
  }
  /** These stay for people who may only read. */
  const readingTools = (...parts: HTMLElement[]) => {
    const box = group(...parts)
    box.classList.add('reading')
    return box
  }
  const letter = (text: string, look: string) => make('span', look, text)
  const toggles = ([['bold', 'B', 'Bold (Ctrl+B)'], ['italic', 'I', 'Italic (Ctrl+I)'], ['underline', 'U', 'Underline (Ctrl+U)'], ['strike', 'S', 'Strikethrough (Ctrl+Shift+X)']] as const).map(
    ([key, face, name]) => button(name, () => toggleText(view, key), letter(face, `f-${key}`), ({ text }) => !!text[key]),
  )

  /** Shows one panel under the toolbar, or hides it if it is open already. */
  const open = (name: string, build: () => HTMLElement[], keep = false) => {
    const close = shown === name && !keep
    shown = close ? '' : name
    panel.hidden = true // so that it opens again with its movement
    panel.replaceChildren(...(close ? [] : build()))
    const drop = DROPS[name]
    panel.classList.toggle('drop', !!drop)
    if (drop) hangUnder(...drop)
    panel.hidden = close
  }
  function hangUnder(tool: string, wide: number): void {
    const { left, width } = bar.querySelector(`[aria-label="${tool}"]`)!.getBoundingClientRect()
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
    const middle = left + width / 2
    const from = Math.max(8, Math.min(middle - 1.6 * rem, document.documentElement.clientWidth - wide * rem - 8))
    panel.style.setProperty('--left', `${from}px`)
    panel.style.setProperty('--wide', `${wide}rem`)
    panel.style.setProperty('--tip', `${middle - from}px`)
  }
  // Like a menu, one that hangs down goes when somebody clicks elsewhere or presses Escape.
  addEventListener('pointerdown', ({ target }) => {
    if (!panel.hidden && panel.classList.contains('drop') && !panel.contains(target as Node) && !bar.contains(target as Node)) closePanel()
  })
  // A click on a tool leaves the keyboard in the text, so the key may be pressed there.
  addEventListener('keydown', ({ key, target }) => {
    if (key !== 'Escape' || panel.hidden) return
    if (!panel.classList.contains('drop') && !panel.parentElement!.contains(target as Node)) return
    closePanel()
    view.focus()
  })
  const closePanel = () => {
    shown = ''
    panel.hidden = true
    panel.replaceChildren()
  }
  const field = (label: string, value: string, act: (value: string) => void, done: string): HTMLElement[] => {
    const input = document.createElement('input')
    input.type = 'text'
    input.value = value
    input.placeholder = label
    input.setAttribute('aria-label', label)
    const use = button(done, () => act(input.value.trim()), document.createTextNode(done))
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault() // or it would also reach the text, which gets the focus back
        act(input.value.trim())
      }
    })
    queueMicrotask(() => input.focus())
    return [input, use]
  }
  const say = (text: string) => make('p', 'problem', text)

  const editLink = () => {
    const now = lookAt(view).text.link ?? ''
    if (view.state.selection.main.empty && !now) return open('link', () => [say('Select the words that should become a link first.')], true)
    selectWholeLink(view)
    open('link', () => {
      const parts = field('Web address', now, (value) => {
        const link = safeLink(/^[a-z]+:/i.test(value) ? value : value.includes('@') && !value.includes('/') ? `mailto:${value}` : `https://${value}`)
        if (value && !link) return panel.append(say('Only web and email addresses can be linked.'))
        formatText(view, { link: value ? link : null })
        closePanel()
        view.focus()
      }, 'Save link')
      if (now) {
        const visit = make('a', '', 'Open')
        visit.setAttribute('href', now)
        visit.setAttribute('target', '_blank')
        visit.setAttribute('rel', 'noopener noreferrer')
        const remove = button('Remove link', () => {
          formatText(view, { link: null })
          closePanel()
        }, document.createTextNode('Remove link'))
        parts.push(visit, remove)
      }
      return [make('span', 'name', 'Link'), ...parts]
    }, true)
  }
  const colors = (name: string, key: 'color' | 'highlight', list: string[]) => () =>
    open(key, () => {
      const now = lookAt(view).text[key] ?? null
      const pick = (value: string | null, label: string) => {
        const swatch = button(label, () => {
          formatText(view, { [key]: value })
          closePanel()
        }, make('span', '', value ? '' : 'None'))
        swatch.className = value ? 'swatch' : 'none'
        if (value) swatch.style.background = value
        if (value === now) swatch.setAttribute('aria-pressed', 'true')
        return swatch
      }
      const own = document.createElement('input')
      own.type = 'color'
      own.setAttribute('aria-label', `Any ${name}`)
      own.addEventListener('change', () => formatText(view, { [key]: own.value.toLowerCase() }))
      return [make('span', 'name', name), pick(null, `No ${name.toLowerCase()}`), ...list.map((value, i) => pick(value, `${name} ${i + 1}`)), own]
    })

  const textColour = colors('Text colour', 'color', COLORS)
  const highlight = colors('Highlight', 'highlight', HIGHLIGHTS)

  const chooser = document.createElement('input')
  chooser.type = 'file'
  chooser.accept = 'image/*'
  chooser.hidden = true
  chooser.id = 'picture-file'
  const problem = (text: string) => open('problem', () => [say(text)], true)
  chooser.addEventListener('change', async () => {
    const file = chooser.files?.[0]
    chooser.value = ''
    if (!file) return
    const wrong = await addPicture(view, file, doc)
    if (wrong) problem(wrong)
    view.focus()
  })

  const runs = () => runsOf(textOf(doc))
  const title = () => titleOf(view.state.doc.toString()) || 'Document'
  const saveAsPage = () => download(toPage(runs(), title()), 'text/html', `${fileName(title())}.html`)
  const saveAsMarkdown = () => download(toMarkdown(runs()), 'text/markdown', `${fileName(title())}.md`)
  const saveAsText = () => download(toPlainText(runs()), 'text/plain;charset=utf-8', `${fileName(title())}.txt`)
  const saveAsWord = () => download(toDocx(runs()), DOCX, `${fileName(title())}.docx`)
  const printIt = () => print(toPage(runs(), title()))
  const saveCopy = () =>
    open('save', () => {
      const act = (label: string, kind: string, note: string, work: () => void) => {
        const made = button(label, () => { work(); closePanel() }, document.createTextNode(label))
        made.dataset.kind = kind // both drawn by the style sheet
        made.dataset.note = note
        return made
      }
      return [
        make('span', 'name', 'Save a copy'),
        act('Web page (.html)', 'HTML', 'Looks the same in any browser', saveAsPage),
        act('Word (.docx)', 'DOC', 'For Word and other office apps', saveAsWord),
        act('Markdown (.md)', 'MD', 'Plain text with simple marks', saveAsMarkdown),
        act('Plain text (.txt)', 'TXT', 'Only the words, for any app', saveAsText),
        act('Print or save as PDF', 'PDF', 'On paper, or as a fixed page', printIt),
      ]
    })

  const list = (block: 'bullet' | 'number' | 'check') => button(BLOCKS[block], () => toggleBlock(view, block), icon(block), ({ line }) => line.block === block)
  const styles = ['h1', 'h2', 'h3', 'quote', 'code'] as const
  const undoButton = button('Undo (Ctrl+Z)', () => void undo.undo(), icon('undo'))
  const redoButton = button('Redo (Ctrl+Y)', () => void undo.redo(), icon('redo'))
  states.push(() => {
    undoButton.disabled = !undo.undoStack.length
    redoButton.disabled = !undo.redoStack.length
  })
  bar.replaceChildren(
    group(undoButton, redoButton),
    group(
      choice('Kind of text', 'kinds', [['', 'Normal text'], ...styles.map((s) => [s, BLOCKS[s]] as [string, string]), ['list', 'List']],
        (value) => value !== 'list' && formatLines(view, { block: (value as Block) || null, done: null }),
        ({ line }) => (!line.block || line.block === 'divider' ? '' : (styles as readonly string[]).includes(line.block) ? line.block : 'list')),
      choice('Font', 'fonts', [['', 'Standard'], ...Object.entries(FONTS).map(([id, { name }]) => [id, name] as [string, string])],
        (value) => formatText(view, { font: value || null }), ({ text }) => text.font ?? ''),
      choice('Text size', 'sizes', [['', 'Size'], ...SIZES.map((size) => [String(size), String(size)] as [string, string])],
        (value) => formatText(view, { size: Number(value) || null }), ({ text }) => String(text.size ?? '')),
    ),
    group(...toggles,
      button('Superscript', () => toggleScript(view, 'super'), letter('x²', ''), ({ text }) => text.script === 'super'),
      button('Subscript', () => toggleScript(view, 'sub'), letter('x₂', ''), ({ text }) => text.script === 'sub'),
      button('Code in a sentence', () => toggleText(view, 'mono'), letter('<>', 'f-mono'), ({ text }) => !!text.mono)),
    group(
      button('Text colour', textColour, letter('A', 'ink-face'), ({ text }) => !!text.color),
      button('Highlight', highlight, letter('A', 'marker-face'), ({ text }) => !!text.highlight),
      button('Link (Ctrl+K)', editLink, icon('link'), ({ text }) => !!text.link)),
    group(list('bullet'), list('number'), list('check'),
      button('Less indent', () => indentLines(view, -1), icon('outdent')), button('More indent', () => indentLines(view, 1), icon('indent'))),
    group(
      choice('Line up text', 'sides', Object.entries(ALIGNS), (value) => formatLines(view, { align: (value as Align) === 'left' ? null : value }), ({ line }) => line.align ?? 'left'),
      button('Dividing line', () => toggleBlock(view, 'divider'), icon('divider'), ({ line }) => line.block === 'divider'),
      button('Add a picture', () => chooser.click(), icon('picture')),
      button('Clear formatting', () => clearFormatting(view), icon('clear'))),
    readingTools(
      button('Find and replace (Ctrl+F)', () => void openSearchPanel(view), icon('find')),
      button('Save a copy', saveCopy, icon('save'))),
    chooser,
  )

  const picturePanel = (at: number, alt: string, width: number) => () => {
    const parts = field('Describe the picture for people who cannot see it', alt, (value) => {
      changePicture(view, at, { alt: value })
      closePanel()
    }, 'Save description')
    const sizes = ([['Small', 33], ['Medium', 66], ['Full width', 100]] as const).map(([label, size]) => {
      const made = button(label, () => {
        changePicture(view, at, { imageWidth: size })
        picture = ''
        closePanel()
      }, document.createTextNode(label))
      made.setAttribute('aria-pressed', String(size === width))
      return made
    })
    return [...parts, ...sizes]
  }
  let picture = ''
  return {
    editLink,
    textColour,
    highlight,
    onProblem: problem,
    addPicture: () => chooser.click(),
    undo: () => void undo.undo(),
    redo: () => void undo.redo(),
    canUndo: () => undo.undoStack.length > 0,
    canRedo: () => undo.redoStack.length > 0,
    saveAsPage,
    saveAsMarkdown,
    saveAsText,
    saveAsWord,
    print: printIt,
    update: () => {
      const look = lookAt(view)
      for (const state of states) state(look)
      const chosen = look.picture && !view.state.readOnly ? `${look.picture.at} ${look.picture.picture.width} ${look.picture.picture.alt}` : ''
      if (chosen !== picture) {
        picture = chosen
        if (chosen && look.picture) {
          const { at, picture: { alt, width } } = look.picture
          const focused = document.activeElement as HTMLElement | null
          open('picture', picturePanel(at, alt, width), true)
          queueMicrotask(() => focused?.focus()) // choosing a picture must not move the cursor out of the text
        } else if (shown === 'picture') closePanel()
      }
      const { main } = view.state.selection
      const line = view.state.doc.lineAt(main.head)
      setText('place', main.empty ? `Line ${line.number}, column ${main.head - line.from + 1}` : `${plural(main.to - main.from, 'character')} selected`)
      const text = view.state.doc.toString()
      setText('count', `${plural(text.match(/[\p{L}\p{N}\p{M}'’_-]+/gu)?.length ?? 0, 'word')}, ${plural([...text.replace(/[\n\ufffc]/g, '')].length, 'character')}`)
    },
  }
}

const plural = (n: number, word: string): string => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`

export const fileName = (title: string): string => title.replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 50) || 'document'

export function download(content: BlobPart, type: string, name: string): void {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([content], { type }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
}

/** Prints from a frame of its own, because the editor only draws the part of a long text that is in view. */
export function print(page: string): void {
  const frame = document.createElement('iframe')
  frame.className = 'print-frame'
  frame.setAttribute('aria-hidden', 'true')
  frame.addEventListener('load', () => {
    const inside = frame.contentWindow!
    inside.addEventListener('afterprint', () => frame.remove())
    inside.focus()
    inside.print()
  })
  frame.srcdoc = page
  document.body.append(frame)
}
