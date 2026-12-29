// The branch graph's layout: which column each commit is in, and which way the lines between them go.
import { MAIN, type BranchId } from './branches.ts'
import type { Commit } from './commits.ts'

export interface GraphDot {
  id: string
  branch: BranchId
  lane: number
}
/** From a commit up to one that follows it. In between it runs in `lane`, which no other line or dot is using there. */
export interface GraphLine {
  parent: number // rows, counted from the oldest commit
  child: number
  lane: number
  branch: BranchId
}
export interface Graph {
  dots: GraphDot[] // one for each commit, in the same order
  lines: GraphLine[]
  lanes: number
}

/** Commits of one branch that follow each other, or a line that needs a lane to itself. It fills a lane from `start` to `end`. */
interface Strand {
  branch: BranchId
  first: number // row of its first commit
  start: number
  end: number
  lane: number
}

/**
 * Takes commits as `commitsOf` gives them, each after its parents. A branch has one lane. Only commits that people
 * made without seeing each other's get another one beside it, as one line through both would say they had.
 */
export function graphOf(commits: readonly Commit[]): Graph {
  const rows = new Map(commits.map(({ id }, row) => [id, row]))
  const strands: Strand[] = []
  const strandAt: Strand[] = [] // for each row
  const tails = new Map<Strand, number>() // the last row of each strand of commits
  const befores: (number | undefined)[] = [] // for each row, the one before it in its strand
  const lines: { parent: number; child: number; branch: BranchId; strand: Strand }[] = []

  commits.forEach(({ branch = MAIN, parents }, row) => {
    const above = parents.flatMap((id) => rows.get(id) ?? []).filter((parent) => parent < row)
    const before = above.find((parent) => strandAt[parent]!.branch === branch && tails.get(strandAt[parent]!) === parent)
    let strand = before === undefined ? undefined : strandAt[before]
    if (!strand) strands.push((strand = { branch, first: row, start: above[0] ?? row - 0.5, end: row, lane: 0 }))
    strandAt.push(strand)
    befores.push(before)
    tails.set(strand, row)
    strand.end = Math.max(strand.end, row + 0.5)
  })

  commits.forEach(({ branch = MAIN, parents }, child) => {
    const own = strandAt[child]!
    parents.forEach((id) => {
      const parent = rows.get(id)
      if (parent === undefined || parent >= child) return
      const other = strandAt[parent]!
      // A new branch leaves its parent at once; one that is merged stays in its own lane until the end.
      if (befores[child] === parent || (own.first === child && own.start === parent)) return lines.push({ parent, child, branch, strand: own })
      let strand = other
      if (other !== own && tails.get(other) === parent) other.end = Math.max(other.end, child)
      else if (child - parent > 1) strands.push((strand = { branch: other.branch, first: parent, start: parent, end: child, lane: 0 }))
      lines.push({ parent, child, branch: other.branch, strand })
    })
  })

  // Main keeps the first lane all the way, also where it has no commits.
  const main = strands.find(({ branch }) => branch === MAIN)
  if (main) [main.start, main.end] = [-Infinity, Infinity]
  const lanes: Strand[][] = []
  for (const strand of [...strands].sort((x, y) => x.start - y.start)) {
    const free = lanes.findIndex((lane) => lane.every(({ start, end }) => end <= strand.start || strand.end <= start))
    strand.lane = free < 0 ? lanes.length : free
    ;(lanes[strand.lane] ??= []).push(strand)
  }
  return {
    dots: commits.map(({ id, branch = MAIN }, row) => ({ id, branch, lane: strandAt[row]!.lane })),
    lines: lines.map(({ strand, ...line }) => ({ ...line, lane: strand.lane })),
    lanes: lanes.length,
  }
}
