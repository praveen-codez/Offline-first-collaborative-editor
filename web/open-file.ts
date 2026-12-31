// Opens a text, Markdown, web page or Word file: as a new document, or at the cursor. The file is read on this device and
// goes in as pasted text would, so only the formatting this app has comes with it.
import type { EditorView } from '@codemirror/view'
import { PICTURE, readPicture } from '../core/format.ts'
import { markdownToHtml } from '../core/markdown.ts'
import { readHtml } from './clipboard.ts'
import { createDocument } from './owner.ts'
import { shrink } from './pictures.ts'
import { docxToHtml } from './read-docx.ts'
import { insertPieces, type Piece } from './rich.ts'

const LARGEST = 2_000_000 // bytes. Every device loads the whole document.
const LARGEST_WORD = 15_000_000 // bytes. Its pictures are made smaller on the way in.
const MOST = 4_000_000 // characters that may come out of one file, pictures included
const WAITING = 'opening' // what a new document is to be filled with, kept across the page starting again
const KINDS = /\.(txt|md|markdown|html?|docx)$/i

export const canOpen = (file: File): boolean => KINDS.test(file.name)

async function read(file: File): Promise<Piece[]> {
  if (!canOpen(file)) throw new Error('Only .txt, .md, .html and .docx files can be opened.')
  const word = /\.docx$/i.test(file.name)
  if (file.size > (word ? LARGEST_WORD : LARGEST)) throw new Error(`That file is too large. The most is ${word ? 15 : 2} MB.`)
  if (word) {
    const html = await docxToHtml(new Uint8Array(await file.arrayBuffer()), async (picture) => {
      const small = await shrink(picture).catch(() => null)
      return small && readPicture({ image: small }) ? small : null
    })
    return checked(readHtml(html))
  }
  const text = (await file.text()).replaceAll(PICTURE, '').replace(/\r\n?/g, '\n')
  const pieces = /\.txt$/i.test(file.name)
    ? text.split('\n').flatMap((line, i) => [...(i ? [{ text: '\n', attributes: {} }] : []), ...(line ? [{ text: line, attributes: {} }] : [])])
    : readHtml(/\.html?$/i.test(file.name) ? text : markdownToHtml(text))
  return checked(pieces)
}

function checked(pieces: Piece[]): Piece[] {
  if (!pieces.length) throw new Error('That file has no text in it.')
  if (JSON.stringify(pieces).length > MOST) throw new Error('That file holds too much for one document.')
  return pieces
}

export async function insertFile(view: EditorView, file: File, onProblem: (text: string) => void): Promise<void> {
  try {
    const pieces = await read(file)
    if (!view.state.readOnly) insertPieces(view, pieces, 'input.paste')
    view.focus()
  } catch (error) {
    onProblem((error as Error).message)
  }
}

export async function openAsNew(file: File, onProblem: (text: string) => void): Promise<void> {
  // Its address is made here: an address without one is the start page.
  const id = await createDocument()
  try {
    sessionStorage.setItem(WAITING, JSON.stringify({ id, pieces: await read(file) }))
  } catch (error) {
    return onProblem(error instanceof DOMException ? 'That file is too large to open here. Use "Insert a file" instead.' : (error as Error).message)
  }
  history.pushState(null, '', `#${id}`) // the back button returns to the document before
  location.reload()
}

/** Fills the new document with the file that was chosen for it. */
export function takeOpened(view: EditorView, docId: string): void {
  const waiting = sessionStorage.getItem(WAITING)
  sessionStorage.removeItem(WAITING)
  const { id, pieces } = JSON.parse(waiting ?? '{}') as { id?: string; pieces?: Piece[] }
  if (pieces && id === docId && !view.state.doc.length && !view.state.readOnly) insertPieces(view, pieces, 'input.paste')
}

/** Asks for a file. It has to be called from a click or a key press. */
export function chooseFile(then: (file: File) => void): void {
  const chooser = document.createElement('input')
  chooser.type = 'file'
  chooser.accept = '.txt,.md,.markdown,.html,.htm,.docx'
  chooser.addEventListener('change', () => chooser.files?.[0] && then(chooser.files[0]))
  chooser.click()
}
