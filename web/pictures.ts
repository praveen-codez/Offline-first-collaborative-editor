// Adds pictures. They are drawn again and made smaller first, which also removes hidden details such as the
// place where a photo was taken.
import type { EditorView } from '@codemirror/view'
import * as Y from 'yjs'
import { LONGEST_PICTURE, PICTURE, readPicture } from '../core/format.ts'
import { insertPieces } from './rich.ts'

const WIDTHS = [1400, 1000, 700, 450]
const WANTED = 280_000 // characters, about 200 KB
const FULL = 8_000_000 // bytes. Every device loads the whole document, so it cannot grow for ever.

/** Null if it worked, or what went wrong. */
export async function addPicture(view: EditorView, file: Blob, doc: Y.Doc, alt = ''): Promise<string | null> {
  if (Y.encodeStateAsUpdate(doc).length > FULL) return 'This document has no room for more pictures.'
  const src = await shrink(file).catch(() => null)
  if (!src || !readPicture({ image: src })) return 'That picture could not be read. Try a JPEG or PNG file.'
  if (view.state.readOnly) return null
  insertPieces(view, [{ text: PICTURE, attributes: { image: src, alt } }])
  return null
}

export async function shrink(file: Blob): Promise<string | null> {
  const picture = await createImageBitmap(file)
  let smallest: string | null = null
  for (const width of WIDTHS) {
    if (width > picture.width && smallest) continue
    const scale = Math.min(1, width / picture.width)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(picture.width * scale))
    canvas.height = Math.max(1, Math.round(picture.height * scale))
    const pen = canvas.getContext('2d')!
    pen.fillStyle = '#fff' // JPEG has no see-through parts
    pen.fillRect(0, 0, canvas.width, canvas.height)
    pen.drawImage(picture, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.85, 0.65]) {
      const data = canvas.toDataURL('image/jpeg', quality)
      if (!smallest || data.length < smallest.length) smallest = data
      if (data.length <= WANTED) return data
    }
  }
  return smallest && smallest.length <= LONGEST_PICTURE ? smallest : null
}
