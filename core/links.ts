// Share links: a document's address with a secret code after it, which gives whoever opens it a role.

export type LinkRight = 'view' | 'suggest' | 'edit' // never more: co-owners are chosen by name
export const LINK_RIGHTS: readonly LinkRight[] = ['view', 'suggest', 'edit']
/** How many days a link lasts. 0: until it is turned off. */
export const LINK_DAYS: readonly number[] = [0, 1, 7, 30]
export const MOST_LINKS = 20
const LONGEST_LABEL = 40

/** As the owner sees it. Nobody else is told of any link. */
export interface LinkInfo {
  code: string
  label: string
  access: LinkRight
  guests: boolean // whether people without an account may use it
  ends: number | null
  joined: number // people whose access came from it
}

export const isLinkCode = (code: string): boolean => /^[A-Za-z0-9_-]{22}$/.test(code)
/** A label as it is stored: one line. It may be empty. */
export const cleanLabel = (label: string): string => label.replace(/[\s\p{C}]+/gu, ' ').trim().slice(0, LONGEST_LABEL).trim()

/** What comes after "#" may end in "~<code>". The place is what is left, and the code null if there is none. */
export function splitLink(hash: string): { place: string; code: string | null } {
  const [place = '', code = ''] = hash.replace(/^#/, '').split('~')
  return { place, code: isLinkCode(code) ? code : null }
}

/** The address that carries a link. */
export const linkHash = (docId: string, code: string): string => `#${docId}~${code}`
