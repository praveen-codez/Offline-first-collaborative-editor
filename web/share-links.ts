// "Share links" in the People window, for the owner: making links, copying them and turning them off.
import { linkHash, MOST_LINKS, type LinkInfo, type LinkRight } from '../core/links.ts'
import type { Ask, RoomState } from '../core/room-messages.ts'
import { element, make, setText, show } from './dom.ts'
import { drawQr } from './qr.ts'

const MAY: Record<LinkRight, string> = { view: 'can view', suggest: 'can suggest', edit: 'can edit' }

export function shareLinks(ask: (ask: Ask) => void): (state: RoomState) => void {
  const label = element<HTMLInputElement>('link-label')
  const right = element<HTMLSelectElement>('link-access')
  const guests = element<HTMLInputElement>('link-guests')
  const days = element<HTMLSelectElement>('link-days')
  const create = element<HTMLButtonElement>('link-create')
  let turning: string | null = null // the link being turned off, while its choices show
  let shown: RoomState | null = null
  let pictured: string | null = null // the link whose QR code shows

  element('link-form').addEventListener('submit', (event) => {
    event.preventDefault()
    ask({ ask: 'link-make', label: label.value, access: right.value as LinkRight, guests: guests.checked, days: Number(days.value) })
    label.value = ''
  })

  const address = (code: string): string => {
    const url = new URL(location.href)
    url.searchParams.delete('device') // it only means something in this browser
    url.hash = linkHash(location.hash.slice(1).split('/')[0]!, code)
    return url.href
  }
  const button = (text: string, act: (button: HTMLElement) => void) => {
    const made = make('button', '', text)
    made.setAttribute('type', 'button')
    made.addEventListener('click', () => act(made))
    return made
  }
  const turnOff = (code: string, remove: boolean) => {
    turning = null
    ask({ ask: 'link-off', code, remove })
  }

  function row({ code, label, access, guests, ends, joined }: LinkInfo, editsAnyway: boolean): HTMLElement {
    const item = make('li')
    const about = make('div', 'about')
    const until = ends === null ? '' : ends <= Date.now() ? 'ended' : `ends ${new Date(ends).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`
    const details = [MAY[access], guests ? 'guests too' : 'signed-in only', until, `${joined} joined`].filter(Boolean)
    about.append(make('strong', '', label || 'Link'), make('span', 'details', details.join(', ')))
    item.append(about)
    if (turning !== code) {
      item.append(
        button('Copy', (copy) => {
          const url = address(code)
          navigator.clipboard.writeText(url).then(
            () => (copy.textContent = 'Copied'),
            () => prompt('Copy this link:', url), // the browser refused
          )
        }),
        button(pictured === code ? 'Hide QR' : 'QR code', () => {
          pictured = pictured === code ? null : code
          draw()
        }),
        button('Turn off', () => {
          turning = code
          draw()
        }),
      )
      if (pictured === code) item.append(drawQr(address(code)))
      return item
    }
    item.append(button('Stop new people', () => turnOff(code, false)))
    if (joined) item.append(button(`Also remove the ${joined} who joined`, () => turnOff(code, true)))
    item.append(button('Cancel', () => {
      turning = null
      draw()
    }))
    if (joined && editsAnyway) about.append(make('span', 'details', 'Everyone else can edit, so those removed still can.'))
    return item
  }

  function draw(): void {
    if (!shown) return
    const { links, access } = shown
    element('link-list').replaceChildren(...links.map((link) => row(link, access === 'edit')))
    create.disabled = links.length >= MOST_LINKS
    setText('link-note', create.disabled ? `That is ${MOST_LINKS} links. Turn one off to make another.` : '')
  }

  return (state) => {
    const isOwner = state.you.role === 'owner'
    show('links-part', isOwner)
    shown = isOwner ? state : null
    draw()
  }
}
