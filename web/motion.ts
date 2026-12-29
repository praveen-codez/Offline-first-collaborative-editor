// Movement that needs a script. Everything else is in the style sheets. Nothing here may delay typing or a choice.
const lessMotion = matchMedia('(prefers-reduced-motion: reduce)')
export const isStill = (): boolean => lessMotion.matches

/** The cards that were not chosen drop out of the page. They are only pictures of them: the choice is made already. */
export function dropCards(cards: Iterable<HTMLElement>): void {
  if (isStill()) return
  let turn = 0
  for (const card of cards) {
    const { left, top, width, height } = card.getBoundingClientRect()
    const picture = card.cloneNode(true) as HTMLElement
    const { backgroundColor, border, borderRadius, color, font, padding, display, gridTemplateColumns, columnGap } = getComputedStyle(card)
    Object.assign(picture.style, { backgroundColor, border, borderRadius, color, font, padding, display, gridTemplateColumns, columnGap, left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` })
    picture.classList.replace('version', 'dropped')
    picture.setAttribute('aria-hidden', 'true')
    picture.inert = true
    document.body.append(picture)
    const side = turn++ % 2 ? 1 : -1
    const fall = picture.animate(
      [{ transform: 'none', opacity: 1 }, { transform: `translate(${side * 14}px, -14px) rotate(${side * 4}deg)`, opacity: 1, offset: 0.25 }, { transform: `translate(${side * 60}px, 180px) rotate(${side * 22}deg)`, opacity: 0 }],
      { duration: 620, easing: 'cubic-bezier(0.4, 0, 0.8, 0.6)' },
    )
    fall.onfinish = fall.oncancel = () => picture.remove()
  }
}
