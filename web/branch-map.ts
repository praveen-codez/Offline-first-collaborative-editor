// The map of the branches. Each branch is a line that leaves the line of its parent where it was started, from left
// to right in time, and ends at its card in the list. The newest one lies nearest to its parent, so no lines cross.
import { MAIN, type BranchId, type BranchInfo } from '../core/branches.ts'

const FIRST = 14 // px from the left to where main starts
const LAST = 30 // px that every line has for itself before its card
const BEND = 14 // px, the radius of a corner

/** The branches in the order of the map: each parent with its newest branch right after it. */
export function inMapOrder(branches: readonly BranchInfo[]): BranchInfo[] {
  const known = new Set(branches.map(({ id }) => id))
  const under = (parent: BranchId): BranchInfo[] =>
    branches.filter((one) => (known.has(one.parent) ? one.parent : MAIN) === parent && one.id !== parent).reverse().flatMap((one) => [one, ...under(one.id)])
  return under(MAIN)
}

export interface MapLine {
  id: BranchId
  parent: BranchId
  look: string // the class with its ink
  live: boolean // somebody is there now
  asks: boolean // it waits to be merged
}

/** Draws lines to the cards in `list`, which are in the order of `lines`; the first is main. `born` is every open branch, oldest first. */
export function drawMap(picture: SVGSVGElement, list: HTMLElement, lines: readonly MapLine[], born: readonly BranchId[]): void {
  const wide = parseFloat(getComputedStyle(list).paddingLeft) || 0
  const high = list.offsetHeight
  picture.setAttribute('width', String(wide))
  picture.setAttribute('height', String(high))
  const cards = [...list.children] as HTMLElement[]
  if (!wide || !high || cards.length !== lines.length) return picture.replaceChildren()
  const gap = Math.min(38, (wide - FIRST - LAST) / Math.max(born.length, 1))
  const x = (id: BranchId) => (id === MAIN ? FIRST : FIRST + (born.indexOf(id) + 1) * gap - gap / 3)
  // A line ends at the name on its card, which stays there when the card opens.
  const y = new Map(lines.map(({ id }, i) => {
    const name = cards[i]!.querySelector<HTMLElement>('.about')!
    return [id, cards[i]!.offsetTop + cards[i]!.clientTop + name.offsetTop + name.offsetHeight / 2]
  }))
  const parts: SVGElement[] = []
  lines.forEach(({ id, parent, look, live, asks }, i) => {
    const [at, from] = [x(id), y.get(parent) ?? y.get(MAIN)!]
    const to = y.get(id)!
    const bend = Math.min(BEND, (to - from) / 2)
    const path = id === MAIN ? `M${FIRST} ${to}H${wide}` : `M${at} ${from}V${to - bend}Q${at} ${to} ${at + bend} ${to}H${wide}`
    const group = part('g', { class: `line ${look}${live ? ' live' : ''}${asks ? ' asks' : ''}` })
    group.style.setProperty('--turn', String(i))
    group.append(part('path', { d: path, pathLength: 1, class: 'track' }))
    if (live) group.append(part('path', { d: path, pathLength: 1, class: 'spark' }))
    group.append(part('circle', { cx: at, cy: id === MAIN ? to : from, r: id === MAIN ? 7 : 5.5 }))
    parts.push(group)
  })
  picture.replaceChildren(...parts.reverse()) // main on top, with the points where others leave it
}

function part(tag: string, attributes: Record<string, string | number>): SVGElement {
  const made = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [name, value] of Object.entries(attributes)) made.setAttribute(name, String(value))
  return made
}
