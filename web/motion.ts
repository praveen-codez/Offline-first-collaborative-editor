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

/**
 * The page of the start screen becomes the page of the document. Call this before the start screen goes, and what it
 * returns once the editor is there. Only an empty sheet moves: the editor itself must not, as it measures its lines.
 */
export function liftPage(start: Element): (editor: Element, desk: Element) => void {
  const at = start.getBoundingClientRect()
  if (isStill() || !at.width) return () => {}
  const box = ({ left, top, right, bottom }: { left: number; top: number; right: number; bottom: number }) => ({ left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${Math.min(bottom, innerHeight) - top}px` })
  const sheet = document.createElement('div')
  sheet.className = 'gliding-page'
  sheet.setAttribute('aria-hidden', 'true')
  Object.assign(sheet.style, box(at))
  document.body.append(sheet)
  return (editor, desk) => {
    if (!sheet.isConnected) return
    document.getElementById('app')!.classList.add('glides')
    const { left, top, right, bottom } = editor.getBoundingClientRect()
    const to = box({ left, top, right, bottom: Math.min(bottom, desk.getBoundingClientRect().bottom) })
    const glide = sheet.animate([{ ...box(at), easing: 'cubic-bezier(0.3, 0, 0.1, 1)' }, { ...to, opacity: 1, offset: 0.78 }, { ...to, opacity: 0 }], { duration: 560 })
    void glide.finished.catch(() => {}).finally(() => sheet.remove())
  }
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

/** A folder swells and bursts into bits of its own colour. Only a picture of it does: the folder itself can go at once. */
export function popAway(folder: HTMLElement): void {
  if (isStill()) return
  const { left, top, width, height } = folder.getBoundingClientRect()
  const holder = document.createElement('ul')
  holder.className = 'popping' // has the style of the list of folders
  holder.setAttribute('aria-hidden', 'true')
  holder.inert = true
  Object.assign(holder.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` })
  holder.style.setProperty('--ink', getComputedStyle(folder).getPropertyValue('--ink'))
  const picture = folder.cloneNode(true) as HTMLElement
  const ring = document.createElement('i')
  ring.className = 'ring'
  holder.append(ring, picture)
  document.body.append(holder)
  const BURST = 190 // when it bursts, after swelling
  picture.animate(
    [
      { transform: 'scale(1)', opacity: 1 },
      { transform: 'scale(0.93) rotate(-1deg)', opacity: 1, offset: 0.25, easing: 'cubic-bezier(0.3, 0, 0.2, 1)' },
      { transform: 'scale(1.13) rotate(2deg)', opacity: 1, offset: 0.7, easing: 'ease-in' },
      { transform: 'scale(0.2) rotate(8deg)', opacity: 0 },
    ],
    { duration: BURST / 0.7, fill: 'forwards' },
  )
  ring.animate([{ transform: 'scale(0.3)', opacity: 0.9 }, { transform: 'scale(1.5)', opacity: 0 }], { duration: 420, delay: BURST, fill: 'forwards', easing: 'cubic-bezier(0.1, 0.7, 0.3, 1)' })
  const BITS = 20
  for (let i = 0; i < BITS; i++) {
    const bit = document.createElement('i')
    bit.className = 'bit'
    holder.append(bit)
    const angle = ((i + Math.random() * 0.7) / BITS) * Math.PI * 2
    const far = 0.55 + Math.random() * 0.45
    const [x, y] = [Math.cos(angle) * far * (width / 2 + 70), Math.sin(angle) * far * (height / 2 + 60)]
    const spin = Math.random() * 500 - 250
    bit.animate(
      [
        { transform: `translate(${x * 0.25}px, ${y * 0.25}px) scale(0.4)`, opacity: 1, easing: 'cubic-bezier(0.1, 0.7, 0.4, 1)' },
        { transform: `translate(${x}px, ${y}px) rotate(${spin}deg)`, opacity: 1, offset: 0.55, easing: 'ease-in' },
        { transform: `translate(${x * 1.1}px, ${y + 70}px) rotate(${spin * 1.6}deg) scale(0.5)`, opacity: 0 },
      ],
      { duration: 720, delay: BURST, fill: 'forwards' },
    )
  }
  void Promise.allSettled(holder.getAnimations({ subtree: true }).map((one) => one.finished)).then(() => holder.remove())
}

/** Does something that moves `parts`, and lets them slide there from where they were. */
export function slideFrom(parts: HTMLElement[], change: () => void): void {
  const before = parts.map((part) => part.getBoundingClientRect())
  if (!isStill()) for (const part of parts) for (const one of part.getAnimations()) one.cancel() // a slide that still runs
  change()
  if (isStill()) return
  parts.forEach((part, i) => {
    const [from, to] = [before[i]!, part.getBoundingClientRect()]
    if (!to.width || (from.left === to.left && from.top === to.top && from.width === to.width)) return
    part.animate(
      [{ transformOrigin: '0 0', transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})` }, { transformOrigin: '0 0', transform: 'none' }],
      { duration: 480, delay: 230, fill: 'backwards', easing: 'cubic-bezier(0.3, 1.35, 0.5, 1)' },
    )
  })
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
