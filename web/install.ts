// Installing the site as an app, with a window and an icon of its own. Only some browsers let a page offer that (Chrome,
// Edge and others built like them). Elsewhere nothing is shown, and people use the menu of their browser.
import { element, show } from './dom.ts'

/** Not in TypeScript's own types, as it is no standard yet. */
interface InstallOffer extends Event {
  prompt(): Promise<unknown>
}

let offer: InstallOffer | null = null

export const canInstall = (): boolean => offer !== null

/** Opens the browser's own question. It can be asked once for each offer; the browser makes a new one if it wants to. */
export function install(): void {
  const asked = offer
  keep(null)
  asked?.prompt().catch(console.error)
}

function keep(next: InstallOffer | null): void {
  offer = next
  show('install', !!next)
}

/** The browser makes its offer some time after the page has loaded, and never inside the installed app. */
export function watchInstall(): void {
  element('install').addEventListener('click', install)
  addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault() // no banner over the page: our button asks when somebody wants it
    keep(event as InstallOffer)
  })
  addEventListener('appinstalled', () => keep(null))
}
