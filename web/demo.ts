// The tour: one lesson at a time. It opens in a window of the app, and as a page of its own (/demo#ten on a projector).
// Each lesson starts when somebody first gets there, as ten editors are a lot of work for a phone.
import { branchDemo } from './branch-demo.ts'
import { element, make, show } from './dom.ts'
import { offlineLesson } from './lesson-offline.ts'
import { versionsLesson } from './lesson-versions.ts'
import { tenPeople } from './ten-people.ts'
import { themePickers } from './theme.ts'
import { CLOSE } from './tour.ts'

const START: Record<string, () => Promise<void> | void> = { versions: versionsLesson, offline: offlineLesson, story: branchDemo, roles: () => {}, ten: tenPeople }
const LESSONS = Object.keys(START)
const started = new Set<string>()
const links = [...document.querySelectorAll<HTMLAnchorElement>('#lessons a')]
const lessonOf = (address: string) => LESSONS.find((name) => address.endsWith(`#${name}`)) ?? LESSONS[0]!

function open(lesson: string): void {
  const now = LESSONS.indexOf(lesson)
  for (const name of LESSONS) show(name, name === lesson)
  links.forEach((link, i) => {
    if (i === now) link.setAttribute('aria-current', 'step')
    else link.removeAttribute('aria-current')
    link.classList.toggle('past', i < now)
  })
  element('lessons').style.setProperty('--now', `${now}`)
  scrollTo({ top: 0, behavior: 'instant' })
  if (started.has(lesson)) return
  started.add(lesson)
  void Promise.resolve(START[lesson]!()).catch(console.error)
}
/** Without a new entry in the browser's history: inside the window, the back button belongs to the page around it. */
function go(lesson: string): void {
  history.replaceState(null, '', `#${lesson}`)
  open(lesson)
}

LESSONS.forEach((name, i) => {
  const following = LESSONS[i + 1]
  if (!following) return
  const next = make('a', 'button main next-lesson', `Next: ${links[i + 1]!.textContent}`)
  next.setAttribute('href', `#${following}`)
  element(name).append(next)
})
document.addEventListener('click', (event) => {
  const link = (event.target as Element).closest<HTMLAnchorElement>('#lessons a, .next-lesson')
  if (!link || event.ctrlKey || event.metaKey) return
  event.preventDefault()
  const lesson = lessonOf(link.href)
  go(lesson)
  if (link.matches('.next-lesson')) element(lesson).querySelector<HTMLElement>('h2')!.focus() // the link has gone, so the keyboard goes on here
})
addEventListener('hashchange', () => open(lessonOf(location.href)))

if (window.parent !== window) {
  document.documentElement.classList.add('framed')
  addEventListener('keydown', (event) => event.key === 'Escape' && !event.defaultPrevented && window.parent.postMessage(CLOSE, location.origin))
}
themePickers()
open(lessonOf(location.href))
