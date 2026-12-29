// The demo page: ten simulated people in ten small editors, and a check that nothing was lost. The part about
// branches is in branch-demo.ts.
import type { EditorView } from '@codemirror/view'
import { branchDemo } from './branch-demo.ts'
import { setClashes } from './clash-box.ts'
import { watchClashes } from './clashes.ts'
import { element, inkOf, make, setText, show } from './dom.ts'
import { createEditor } from './editor.ts'
import { showHistory } from './history.ts'
import { forgetUndo } from './rich.ts'
import { Simulation, type SimPerson } from './simulation.ts'
import { themePickers } from './theme.ts'

const STEP = 90 // ms between edits
const SEND_AFTER = 400 // ms after the visitor stops typing
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

themePickers()
const sim = await Simulation.create()
const switches = new Map<SimPerson, HTMLInputElement>()
let sendTimer: ReturnType<typeof setTimeout> | undefined

for (const [i, person] of sim.people.entries()) {
  const box = windowOf(person)
  box.style.setProperty('--turn', `${i}`)
  element('people').append(box)
}
showHistory(element<HTMLDetailsElement>('history'), element('history-list'), sim.people[0]!.doc, sim.people[0]!.policy)

function windowOf(person: SimPerson): HTMLElement {
  const box = make('section', 'person')
  box.setAttribute('aria-label', person.name)
  const top = make('header')
  const heading = make('h2', inkOf(person.name), person.name)
  if (person.owner) heading.append(make('span', 'role', ' (owner)'))
  const label = make('label')
  const toggle = document.createElement('input')
  toggle.type = 'checkbox'
  toggle.checked = true
  toggle.setAttribute('role', 'switch')
  toggle.setAttribute('aria-label', `${person.name} is online`)
  toggle.addEventListener('change', () => setOnline(person, toggle.checked))
  switches.set(person, toggle)
  label.append(make('span', 'state', 'Online'), toggle)
  const page = make('div', 'page')
  top.append(heading, label)
  box.append(top, page)

  let view: EditorView
  const { doc, recorder, presence, policy, owner } = person
  const clashes = watchClashes({
    doc,
    recorder,
    policy,
    signer: () => owner,
    onChange: (found) => {
      view.dispatch({ effects: setClashes.of(found) })
      if (owner) setText('clash-count', countText(found.filter((clash) => !clash.duplicates).length))
    },
  })
  view = createEditor(page, doc, { onPick: owner && ((clash, text) => void clashes.pick(clash, text).then((done) => done && forgetUndo(view)).catch(console.error)), presence })
  view.contentDOM.setAttribute('aria-label', `${person.name}'s copy`)
  // Like the real app, send a moment after typing stops.
  doc.on('update', (_update: Uint8Array, origin: unknown) => {
    if (origin === 'remote') return
    hideResult()
    clearTimeout(sendTimer)
    sendTimer = setTimeout(() => sim.syncAll(), SEND_AFTER)
  })
  return box
}

function setOnline(person: SimPerson, online: boolean): void {
  sim.setOnline(person, online)
  const toggle = switches.get(person)!
  toggle.checked = online
  const box = toggle.closest('.person')!
  box.classList.toggle('is-offline', !online)
  box.querySelector('.state')!.textContent = online ? 'Online' : 'Offline'
}

const hideResult = () => show('result', false) // it describes the documents as they were

/** Only one of the buttons works at a time. */
async function busy(work: () => Promise<void>): Promise<void> {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>('#controls button')]
  for (const button of buttons) button.disabled = true
  try {
    await work()
  } catch (error) {
    console.error(error)
    setText('stage', 'The demo stopped because of an error. Reload the page to start again.')
  } finally {
    for (const button of buttons) button.disabled = false
  }
}

async function edits(count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    await sim.step()
    await wait(STEP)
  }
}

async function play(): Promise<void> {
  element('controls').parentElement!.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  for (const person of sim.people) if (!person.online) setOnline(person, true)
  setText('stage', 'Everyone is online and editing. Changes appear everywhere.')
  await edits(20)
  sim.syncAll()
  const away = sim.some(5)
  for (const person of away) setOnline(person, false)
  setText('stage', `${listOf(away)} are offline. All ten keep editing.`)
  await edits(45)
  setText('stage', 'Everyone is back online, and the copies are merging.')
  for (const person of away) {
    setOnline(person, true)
    await wait(250)
  }
  await verify()
}

async function verify(): Promise<void> {
  for (const person of sim.people) if (!person.online) setOnline(person, true)
  sim.syncAll()
  await sim.tidy()
  const { copies, edits, typed, sameText, problems } = sim.check()
  const passed = sameText && !problems.length
  setText('verdict', passed ? 'Nothing was lost' : 'Something was lost')
  setText(
    'proof',
    `${copies - 1} people and the server hold ${sameText ? 'exactly the same text' : 'different texts'}. ` +
      `This page kept its own list of ${edits} edits, ${typed} typed characters in all, and looked for each one in all ${copies} copies, including text deleted since.`,
  )
  element('figures').replaceChildren(...[[edits, 'edits'], [typed, 'characters'], [copies, 'copies']].map(([number, of]) => {
    const figure = make('div')
    figure.append(make('dt', '', `${of}`), make('dd', '', `${number}`))
    return figure
  }))
  element('problems').replaceChildren(...[...new Set(problems)].slice(0, 10).map((problem) => make('li', '', problem)))
  element('result').classList.toggle('failed', !passed)
  show('result')
  setText('stage', 'Everyone is online.')
}

async function settle(): Promise<void> {
  let count = 0
  setText('stage', `${sim.people[0]!.name} is choosing.`)
  while (count < 200 && (await sim.settleOne())) {
    count++
    await wait(250)
  }
  await verify()
}

/** Where people wrote different things, as the owner sees it. */
function countText(count: number): string {
  if (!count) return 'No clashes.'
  return `${count === 1 ? '1 clash' : `${count} clashes`}. Choose a version in ${sim.people[0]!.name}'s window, or settle them all.`
}
const listOf = (people: SimPerson[]): string =>
  people.map(({ name }) => name).join(', ').replace(/, ([^,]*)$/, ' and $1')

element('play').addEventListener('click', () => void busy(play))
element('verify').addEventListener('click', () => void busy(verify))
element('settle').addEventListener('click', () => void busy(settle))
branchDemo()
