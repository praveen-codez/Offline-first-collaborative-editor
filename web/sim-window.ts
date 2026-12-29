// The window of one simulated person: their own small editor, and a switch that takes them offline.
import type { EditorView } from '@codemirror/view'
import type { Clash } from '../core/clashes.ts'
import { setClashes } from './clash-box.ts'
import { watchClashes } from './clashes.ts'
import { inkOf, make } from './dom.ts'
import { createEditor } from './editor.ts'
import { forgetUndo } from './rich.ts'
import type { Simulation, SimPerson } from './simulation.ts'

export interface SimWindow {
  box: HTMLElement
  setOnline: (online: boolean) => void
}
export interface SimWindowOptions {
  /** This person changed something, by hand or in the simulation. */
  onEdit: () => void
  onClashes?: (clashes: Clash[]) => void
  onSwitch?: (online: boolean) => void
}

export function simWindow(sim: Simulation, person: SimPerson, { onEdit, onClashes, onSwitch }: SimWindowOptions): SimWindow {
  const box = make('section', 'person')
  box.setAttribute('aria-label', person.name)
  const top = make('header')
  const heading = make('h3', inkOf(person.name), person.name)
  if (person.owner) heading.append(make('span', 'role', ' (owner)'))
  const label = make('label')
  const toggle = document.createElement('input')
  toggle.type = 'checkbox'
  toggle.checked = true
  toggle.setAttribute('role', 'switch')
  toggle.setAttribute('aria-label', `${person.name} is online`)
  const state = make('span', 'state', 'Online')
  const setOnline = (online: boolean) => {
    sim.setOnline(person, online)
    toggle.checked = online
    box.classList.toggle('is-offline', !online)
    state.textContent = online ? 'Online' : 'Offline'
    onSwitch?.(online)
  }
  toggle.addEventListener('change', () => setOnline(toggle.checked))
  label.append(state, toggle)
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
      onClashes?.(found)
    },
  })
  view = createEditor(page, doc, { onPick: owner && ((clash, text) => void clashes.pick(clash, text).then((done) => done && forgetUndo(view)).catch(console.error)), presence })
  view.contentDOM.setAttribute('aria-label', `${person.name}'s copy`)
  doc.on('update', (_update: Uint8Array, origin: unknown) => {
    if (origin !== 'remote') onEdit()
  })
  return { box, setOnline }
}
