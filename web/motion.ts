// Movement that needs a script. Everything else is in the style sheets. Nothing here may delay typing or a choice.
const lessMotion = matchMedia('(prefers-reduced-motion: reduce)')
export const isStill = (): boolean => lessMotion.matches

/** Tells the style sheet where the pointer is, from -1 to 1, so that layers can move at different speeds. */
export function followPointer(area: HTMLElement): void {
  let frame = 0
  area.addEventListener('pointermove', ({ clientX, clientY, pointerType }) => {
    if (pointerType !== 'mouse' || isStill()) return
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      area.style.setProperty('--across', ((clientX / innerWidth) * 2 - 1).toFixed(3))
      area.style.setProperty('--down', ((clientY / innerHeight) * 2 - 1).toFixed(3))
    })
  })
}

/** A copy of the page gets small and flies into a folder, which takes it with a nudge. */
export function flyInto(page: Element, folder: Element): void {
  if (isStill()) return
  const from = page.getBoundingClientRect()
  const to = folder.getBoundingClientRect()
  const top = Math.max(from.top, 0)
  const height = Math.min(from.bottom, innerHeight) - top
  if (height < 1) return
  const copy = document.createElement('div')
  copy.className = 'flying-page'
  copy.setAttribute('aria-hidden', 'true')
  Object.assign(copy.style, { left: `${from.left}px`, top: `${top}px`, width: `${from.width}px`, height: `${height}px` })
  document.body.append(copy)
  const across = to.left + to.width / 2 - (from.left + from.width / 2)
  const down = to.top + to.height / 2 - (top + height / 2)
  const flight = copy.animate(
    [
      { transform: 'none', opacity: 0.95, easing: 'cubic-bezier(0.3, 0, 0.3, 1)' },
      { transform: `translate(${across * 0.12}px, ${down * 0.1 - 20}px) scale(0.5) rotate(-7deg)`, opacity: 1, offset: 0.45, easing: 'cubic-bezier(0.6, 0, 0.7, 0.6)' },
      { transform: `translate(${across}px, ${down}px) scale(0.03) rotate(14deg)`, opacity: 1 },
    ],
    { duration: 820 },
  )
  flight.onfinish = () => folder.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.22)' }, { transform: 'scale(0.94)' }, { transform: 'scale(1)' }], { duration: 420, easing: 'ease-out' })
  void flight.finished.catch(() => {}).finally(() => copy.remove())
}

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
