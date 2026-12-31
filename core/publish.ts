// The public page of a document: a fixed copy of main for anybody to read. The owner's page and the room both make
// it from the text with this, so the room can tell whether it is what the owner looked at.
import type * as Y from 'yjs'
import { toPage } from './export.ts'
import { runsOf } from './format.ts'
import { titleOf, UNTITLED } from './title.ts'

export const LARGEST_PAGE = 5_000_000 // bytes
export const LONGEST_REPORT = 500
export const isPageName = (name: string): boolean => /^[0-9a-f]{16}$/.test(name)

/** The page without anything that depends on who serves it. It holds the words and their look, and no names or history. */
export const pageOf = (text: Y.Text): string => toPage(runsOf(text), titleOf(text.toString()) || UNTITLED)

export async function versionOf(page: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(page))
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The page as it is served, with a way to report it. It needs no script. */
export function withReport(page: string, name: string): string {
  const report = `<hr style="margin-top:3rem"><details><summary>Report this page</summary><form method="post" action="/p/${name}/report"><p><label>What is wrong with it?<br><textarea name="reason" required maxlength="${LONGEST_REPORT}" rows="4" style="width:100%"></textarea></label></p><button>Send report</button></form></details>`
  return page.replace(/<\/body><\/html>$/, () => `${report}</body></html>`)
}
