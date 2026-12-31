// Merging without internet: one device saves its copy as a file, another brings it in. The file holds the whole
// document, so nothing can be missing from it, and bringing it in twice does nothing the second time.
import * as Y from 'yjs'
import { addsAnything, holdsPick } from './changes.ts'
import { createDoc } from './doc.ts'
import type { BranchId } from './branches.ts'

/** Transaction origin of changes brought in from a file. They are someone else's, and still to be sent. */
export const HANDED = 'handed'
export const LARGEST_HANDOVER = 16_000_000 // bytes, what the server takes in one message

const MARK = 'VARIORUM\n'
const FORMAT = 1
const LONGEST_HEADER = 500

export interface Handover {
  docId: string
  branch: BranchId
  state: Uint8Array
}

/** Its message is for the person who chose the file. */
export class HandoverError extends Error {}

export function writeHandover(docId: string, branch: BranchId, doc: Y.Doc): Uint8Array<ArrayBuffer> {
  const state = Y.encodeStateAsUpdate(doc)
  const header = new TextEncoder().encode(`${MARK}${JSON.stringify({ format: FORMAT, doc: docId, branch, size: state.length })}\n`)
  const file = new Uint8Array(header.length + state.length)
  file.set(header)
  file.set(state, header.length)
  return file
}

export function readHandover(file: Uint8Array): Handover {
  if (file.length > LARGEST_HANDOVER) throw new HandoverError('That file is too large. The most is 16 MB.')
  const start = new TextDecoder().decode(file.subarray(0, MARK.length))
  if (start !== MARK) throw new HandoverError('That is not a file of changes from Variorum.')
  const damaged = new HandoverError('That file is damaged. Ask for it again.')
  const end = file.subarray(0, LONGEST_HEADER).indexOf(10, MARK.length)
  if (end < 0) throw damaged
  let header: { format?: unknown; doc?: unknown; branch?: unknown; size?: unknown }
  try {
    header = JSON.parse(new TextDecoder().decode(file.subarray(MARK.length, end))) as typeof header
  } catch {
    throw damaged
  }
  if (header.format !== FORMAT) throw new HandoverError('That file is from a newer version of Variorum. Reload this page while online, then try again.')
  const { doc: docId, branch, size } = header
  const state = file.slice(end + 1)
  if (typeof docId !== 'string' || typeof branch !== 'string' || size !== state.length) throw damaged
  try {
    Y.applyUpdate(createDoc(), state)
  } catch {
    throw damaged
  }
  return { docId, branch: branch as BranchId, state }
}

/** What bringing a state in would do: whether it adds anything, and whether it carries a pick this copy lacks. */
export function lookAtHandover(doc: Y.Doc, state: Uint8Array): { adds: boolean; picks: boolean } {
  const adds = addsAnything(doc, Y.decodeUpdate(state))
  const trial = createDoc()
  Y.applyUpdate(trial, Y.encodeStateAsUpdate(doc))
  Y.applyUpdate(trial, state)
  const missing = Y.encodeStateAsUpdate(trial, Y.encodeStateVector(doc))
  return { adds, picks: holdsPick(Y.decodeUpdate(missing), true) }
}
