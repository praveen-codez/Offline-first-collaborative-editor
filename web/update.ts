// Keeps the app itself on the device, so it opens with no internet, and moves people to new versions.
const CHECK_EVERY = 60 * 60 * 1000

/** Reloads into a new version if nobody has typed since the page opened. Otherwise calls `offer`. */
export function keepAppUpToDate(offer: () => void): void {
  const worker = navigator.serviceWorker
  if (!worker) return
  let typed = false
  addEventListener('beforeinput', () => (typed = true), { capture: true, once: true })

  let hadVersion = !!worker.controller
  worker.addEventListener('controllerchange', () => {
    if (!hadVersion) hadVersion = true // the first visit only stores the version already open
    else if (typed) offer()
    else location.reload()
  })
  worker
    .register('/sw.js')
    .then((registration) => {
      const check = () => void registration.update().catch(() => {}) // offline is fine
      setInterval(check, CHECK_EVERY)
      addEventListener('online', check)
    })
    .catch(console.error)
}
