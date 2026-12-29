// A lesson of the tour: two people, one of whom loses the internet. The visitor does it, and each step ticks itself off.
import { textOf } from '../core/doc.ts'
import { element, setText } from './dom.ts'
import { simWindow } from './sim-window.ts'
import { Simulation } from './simulation.ts'

const SEND_AFTER = 400 // ms after the visitor stops typing

export async function offlineLesson(): Promise<void> {
  const sim = await Simulation.create(Math.random, ['Asha', 'Ravi'])
  const [asha, ravi] = sim.people as [Simulation['people'][number], Simulation['people'][number]]
  const steps = [...element('offline-steps').children]
  let step = 0
  let before = '' // the text when somebody went offline
  let clashes = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const textIn = ({ doc }: typeof asha) => textOf(doc).toString()

  const look = () => {
    const apart = sim.people.some(({ online }) => !online)
    if (step === 0 && apart) {
      before = textIn(asha)
      step = 1
    }
    if (step === 1 && textIn(asha) !== before && textIn(ravi) !== before) step = 2
    if (step === 1 && !apart) step = 0 // back too early: there was nothing to see
    if (step === 2 && !apart) step = 3
    steps.forEach((one, i) => {
      one.classList.toggle('done', i < step)
      if (i === step) one.setAttribute('aria-current', 'step')
      else one.removeAttribute('aria-current')
    })
    if (step < 3) return setText('offline-result', '')
    setText('offline-result', clashes ? 'Both windows are the same again. You changed the same words twice, so Asha, the owner, chooses a card.' : 'Both windows are the same again, and nothing was lost.')
  }
  element('offline-pages').replaceChildren(...[asha, ravi].map((person) => simWindow(sim, person, {
    onEdit: () => {
      clearTimeout(timer)
      timer = setTimeout(() => sim.syncAll(), SEND_AFTER)
      look()
    },
    onClashes: (found) => {
      if (person.owner) clashes = found.filter((clash) => !clash.duplicates).length
      look()
    },
    onSwitch: look,
  }).box))
  look()
}
