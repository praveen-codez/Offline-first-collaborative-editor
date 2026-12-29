// Branches: names and addresses. Their text is an ordinary document, started as a full copy of another branch.

/** 12 hex characters, or '' for main. */
export type BranchId = string
export const MAIN: BranchId = ''
export const MAIN_NAME = 'main'
export const MOST_OPEN = 20
/** Closed ones stay stored, so there is a limit for all of them too. */
export const MOST_BRANCHES = 100
const LONGEST_NAME = 40

export interface BranchInfo {
  id: BranchId
  name: string
  parent: BranchId // the branch it was copied from
  by: string // who made it
  closed: boolean // out of the way and read-only, but not deleted
  mayClose: boolean // whether the person this is sent to may close it, or open it again
}

export const isBranchId = (id: string): boolean => /^[0-9a-f]{12}$/.test(id)

/** What comes after "#" in a link, and what a device's copy is stored under: "<document>" or "<document>/<branch>". */
export const placeOf = (docId: string, branch: BranchId): string => (branch ? `${docId}/${branch}` : docId)
export function readPlace(place: string): { docId: string; branch: BranchId } | null {
  const [, docId, branch = MAIN] = place.match(/^([0-9a-f]{32})(?:\/([0-9a-f]{12}))?$/) ?? []
  return docId ? { docId, branch } : null
}

/** A name as it is stored: one line, no double spaces. '' if nothing is left. */
export const cleanBranchName = (name: string): string => name.replace(/[\s\p{C}]+/gu, ' ').trim().slice(0, LONGEST_NAME).trim()

export const branchName = (branches: readonly BranchInfo[], id: BranchId): string =>
  id === MAIN ? MAIN_NAME : (branches.find((branch) => branch.id === id)?.name ?? 'another branch')
