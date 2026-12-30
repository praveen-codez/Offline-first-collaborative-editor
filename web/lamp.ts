// The change of theme, like a lamp that is turned down and up again. The two themes have different colours, and halfway
// between them nothing could be read, so they never mix: the page changes while the lamp is out. A layer above the live
// page does the dimming, so people can go on typing.
const OUT = 210 // until it is dark, as in styles/base.css
const ON = 300

let lamp: HTMLElement | null = null
let next: ReturnType<typeof setTimeout> | undefined

/** Runs `apply` when it is dark. A second change while the lamp still moves turns it from where it is. */
export function dimLamp(apply: () => void): void {
  clearTimeout(next)
  if (!lamp) {
    lamp = document.createElement('div')
    lamp.className = 'lamp'
    lamp.setAttribute('aria-hidden', 'true')
    // The desk around the page, and then all of it
    lamp.append(document.createElement('i'), document.createElement('i'))
    lamp.popover = 'manual' // also above open menus and windows
    document.body.append(lamp)
    lamp.showPopover()
    lamp.getBoundingClientRect() // so that it starts from light
  }
  const { classList } = lamp
  const root = document.documentElement.classList
  classList.add('is-out')
  next = setTimeout(() => {
    root.add('changes-theme') // no colour may take its own time now
    apply()
    document.body.getBoundingClientRect()
    root.remove('changes-theme')
    classList.remove('is-out')
    next = setTimeout(() => {
      lamp?.remove()
      lamp = null
    }, ON)
  }, OUT)
}
