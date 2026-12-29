// The branch graph: lines and dots in the margin of a list of commits. The list says the same in words, so the
// drawing is hidden from screen readers.
import { MAIN, type BranchId } from '../core/branches.ts'
import type { Commit } from '../core/commits.ts'
import { graphOf } from '../core/graph.ts'
import { make } from './dom.ts'

const LANE = 16 // px between lanes, less when there are many
const WIDEST = 96
const DOT = 5 // radius
const FIRST_LINE = 23 // px from the top of a list item to the middle of its message
const COLOURS = 3 // style.css has this many that everyone can tell apart; the branches after them are grey

/**
 * `holder` contains the list and scrolls it. Each list item has its commit's ID in `data-id`. The function it returns
 * draws the graph. `order` is every branch, oldest first, so that a new branch does not change the others' colours.
 */
export function commitGraph(holder: HTMLElement, list: HTMLElement, legend: HTMLElement): (commits: Commit[], order: readonly BranchId[], nameOf: (id: BranchId) => string) => void {
  const picture = svg('svg', { 'aria-hidden': 'true' })
  holder.prepend(picture)
  let commits: Commit[] = []
  let order: readonly BranchId[] = []

  function draw(): void {
    const { dots, lines, lanes } = graphOf(commits)
    const gap = Math.min(LANE, WIDEST / Math.max(lanes, 1))
    const width = Math.ceil(gap * Math.max(lanes - 1, 0)) + 2 * (DOT + 2)
    holder.style.setProperty('--graph', `${width}px`)
    const items = new Map([...list.children].map((item) => [(item as HTMLElement).dataset.id, item as HTMLElement]))
    const tops = dots.map(({ id }) => (items.get(id)?.offsetTop ?? 0) + FIRST_LINE)
    const x = (lane: number) => DOT + 2 + lane * gap
    const colour = colours(commits, order)

    const paths = lines.map(({ parent, child, lane, branch }) => {
      const [from, to, side] = [x(dots[parent]!.lane), x(dots[child]!.lane), x(lane)]
      let path = `M${from} ${tops[parent]}`
      if (from !== side) path += curve(from, tops[parent]!, side, tops[parent + 1]!)
      if (to !== side) path += `V${tops[child - 1]}${curve(side, tops[child - 1]!, to, tops[child]!)}`
      return svg('path', { d: `${path}V${tops[child]}`, class: colour(branch) })
    })
    const circles = dots.map(({ lane, branch }, row) =>
      svg('circle', { cx: x(lane), cy: tops[row]!, r: DOT, class: `${colour(branch)}${commits[row]!.kind === 'merge' ? ' merge' : ''}` }))
    picture.setAttribute('width', String(width))
    picture.setAttribute('height', String(list.offsetHeight))
    picture.replaceChildren(...paths, ...circles)
  }
  new ResizeObserver(draw).observe(list) // also when a closed panel opens, or a longer line wraps

  return (newCommits, newOrder, nameOf) => {
    commits = newCommits
    order = newOrder
    const colour = colours(commits, order)
    const shown = branchesIn(commits, order)
    legend.replaceChildren(...shown.map((id) => make('li', colour(id), nameOf(id))))
    legend.hidden = shown.length < 2
    draw()
  }
}

const curve = (x1: number, y1: number, x2: number, y2: number): string => `C${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}`

/** Main first, then the others from oldest to newest. */
function branchesIn(commits: readonly Commit[], order: readonly BranchId[]): BranchId[] {
  const used = new Set(commits.map(({ branch = MAIN }) => branch))
  return [...new Set([MAIN, ...order, ...used])].filter((id) => used.has(id))
}
function colours(commits: readonly Commit[], order: readonly BranchId[]): (id: BranchId) => string {
  const others = branchesIn(commits, order).filter((id) => id !== MAIN)
  return (id) => {
    if (id === MAIN) return 'lane-main'
    const place = others.indexOf(id)
    return place < COLOURS ? `lane-${place}` : 'lane-more'
  }
}

function svg(tag: string, attributes: Record<string, string | number>): SVGElement {
  const created = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [name, value] of Object.entries(attributes)) created.setAttribute(name, String(value))
  return created
}
