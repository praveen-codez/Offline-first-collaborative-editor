// Small helpers for building pages. Text only ever goes in as plain text, as names and words come from others.
export const element = <T extends HTMLElement>(id: string): T => {
  const found = document.getElementById(id)
  if (!found) throw new Error(`Missing #${id}`)
  return found as T
}
export const show = (id: string, visible = true): void => {
  element(id).hidden = !visible
}
/** Screen readers announce every change to some lines, so leave them alone when nothing changed. */
export function setText(id: string, text: string): void {
  if (element(id).textContent !== text) element(id).textContent = text
}
export function make(tag: string, className = '', text = ''): HTMLElement {
  const created = document.createElement(tag)
  if (className) created.className = className
  created.textContent = text
  return created
}

/** Shown for a name where there is no room for it. */
export const initialOf = (name: string): string => [...name.trim()][0]?.toUpperCase() ?? '?'

/** Colours that people chose, by name. */
const chosenInks = new Map<string, number>()
export function useInks(inks: Record<string, number>): void {
  for (const [name, ink] of Object.entries(inks)) chosenInks.set(name, ink)
}

/** A class that gives each name one ink colour, the same on every device unless they chose one. Two names can share one. */
export function inkOf(name: string): string {
  const chosen = chosenInks.get(name)
  if (chosen !== undefined) return `ink-${chosen}`
  let hash = 0
  for (const letter of name) hash = (hash * 3351 + letter.codePointAt(0)!) % 9973 // 3351 keeps the demo's ten names apart
  return `ink-${hash % 10}`
}
