// Merge requests: someone asks for a branch to be merged into the one it was copied from.
import type { BranchId } from './branches.ts'

export type RequestState = 'open' | 'merged' | 'declined' | 'withdrawn'
export const LONGEST_REQUEST = 200

export interface RequestInfo {
  n: number // 1, 2, 3... in this document
  branch: BranchId
  by: string // who asked
  message: string
  state: RequestState
  decidedBy: string | null
  answer: string // why it was declined
  yours: boolean // the person this is sent to asked for it
}
