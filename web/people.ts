// The "People" window: who owns the document, who may do what, and invitations. The server checks every request
// again, so hiding a control here is only for clarity.
import type { Ask, PersonInfo } from '../core/room-messages.ts'
import { may, USERNAME, type GivenRole, type LinkAccess as Rule, type Role } from '../core/roles.ts'
import type { Access } from './access.ts'
import { element, initialOf, inkOf, make, setText, show } from './dom.ts'

export const ROLE_NAMES: Record<Role, string> = {
  owner: 'Owner',
  coowner: 'Co-owner',
  editor: 'Can edit',
  viewer: 'Can view',
  blocked: 'No access',
  waiting: 'Waiting to be let in',
  uninvited: 'Not invited',
  'guest-refused': 'Must sign in',
  gone: 'Deleted',
}
const GIVEN: GivenRole[] = ['coowner', 'editor', 'viewer', 'blocked']
const YOURS: Partial<Record<Role, string>> = {
  owner: 'You are the owner. You decide who can open and change this document, and you settle clashes.',
  coowner: 'You are a co-owner. You can edit, settle clashes, and accept or reject offline changes.',
  editor: 'You can edit this document.',
  viewer: 'You can read this document, but not change it.',
}

export function peoplePanel(access: Access, ask: (ask: Ask) => void): { update: () => void; noAccount: (name: string) => void } {
  const dialog = element<HTMLDialogElement>('people-window')
  const rule = element<HTMLSelectElement>('access-rule')
  const guests = element<HTMLInputElement>('access-guests')
  const protect = element<HTMLInputElement>('protect-main')
  const email = element<HTMLInputElement>('invite-email')
  const inviteRole = element<HTMLSelectElement>('invite-role')

  element('people-open').addEventListener('click', () => dialog.showModal())
  element('people-close').addEventListener('click', () => dialog.close())
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close() // outside the window
  })
  // Each rule on its own: news from the server between two choices could have put the other one back.
  rule.addEventListener('change', () => ask({ ask: 'access', access: rule.value as Rule }))
  guests.addEventListener('change', () => ask({ ask: 'guests', on: guests.checked }))
  protect.addEventListener('change', () => ask({ ask: 'protect', on: protect.checked }))
  element('invite').addEventListener('submit', (event) => {
    event.preventDefault()
    const address = email.value.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+$/.test(address) && !USERNAME.test(address)) return setText('invite-result', 'Type a username or an email address.')
    ask({ ask: 'invite', email: address, role: inviteRole.value as GivenRole })
    setText('invite-result', `${address} can use this document's link after signing in${address.includes('@') ? ' with Google' : ''}. Nothing is sent to them, so send them the link.`)
    email.value = ''
  })

  const update = () => {
    const { state } = access
    show('people-offline', !state)
    show('people-online', !!state)
    if (!state) return
    const { you, owner } = state
    const isOwner = you.role === 'owner'
    const ink = owner ? inkOf(owner.name) : ''
    element('owner-face').parentElement!.className = `owner-card ${ink}`
    element('owner-face').dataset.initial = owner ? initialOf(owner.name) : '?'
    setText('owner-name', owner ? owner.name : 'Nobody')
    setText('owner-email', owner?.email ?? owner?.username ?? '')
    setText('your-role', owner ? (YOURS[you.role] ?? '') : you.role === 'editor' ? 'This document has no owner, so anyone with the link can edit it and nobody can settle clashes or change these rules.' : '')

    show('rules', isOwner)
    // Changing these while someone has the list open would close it.
    if (document.activeElement !== rule) rule.value = state.access
    guests.checked = state.guests
    protect.checked = state.protectedMain
    setText('rules-note', noteFor(state.access, state.guests))
    show('invite', isOwner)

    showHere([...new Set(state.here.map(({ name }) => name))])
    const here = new Map(state.here.map((person) => [person.name, person] as const))
    const list = element('everyone')
    const everyone = may(you.role, 'settle') ? state.people : []
    show('everyone-part', may(you.role, 'settle'))
    if (list.contains(document.activeElement) && document.activeElement instanceof HTMLSelectElement) return
    const order = (person: PersonInfo) => [person.role !== 'waiting', person.role !== 'owner', !person.given, person.name].join()
    list.replaceChildren(...[...everyone].sort((x, y) => (order(x) < order(y) ? -1 : 1)).map((person, turn) => {
      const item = row(person, isOwner, here.has(person.name), you.id)
      item.style.setProperty('--turn', `${turn}`)
      return item
    }))
  }

  /** Those who have the same text open now, as faces. */
  function showHere(names: string[]): void {
    const key = names.join('\n')
    const faces = element('here-faces')
    if (faces.dataset.shown === key) return
    faces.dataset.shown = key
    faces.replaceChildren(...names.slice(0, 10).map((name) => {
      const face = faceOf(name)
      face.title = name
      return face
    }))
    setText('here-count', `${names.length} here now`)
  }

  function row(person: PersonInfo, mayChange: boolean, isHere: boolean, you: string | null): HTMLElement {
    const item = make('li', `${inkOf(person.name)}${isHere ? ' here' : ''}${person.role === 'waiting' ? ' waits' : ''}`)
    item.append(faceOf(person.name))
    const about = make('div', 'about')
    about.append(make('strong', '', person.name + (person.id === you ? ' (you)' : '')))
    const details = [person.invited ? 'invited, has not opened it yet' : (person.email ?? person.username ?? (person.guest ? 'guest' : '')), isHere ? 'here now' : ''].filter(Boolean)
    if (details.length) about.append(make('span', 'details', details.join(', ')))
    item.append(about)
    if (!mayChange || person.role === 'owner') {
      item.append(make('span', 'role', ROLE_NAMES[person.role]))
      return item
    }
    const give = (role: GivenRole | null) => ask({ ask: 'role', id: person.id, role })
    if (person.role === 'waiting') {
      for (const [label, role] of [['Let them edit', 'editor'], ['Let them view', 'viewer'], ['Refuse', 'blocked']] as const) {
        const button = make('button', '', label)
        button.setAttribute('type', 'button')
        button.addEventListener('click', () => give(role))
        item.append(button)
      }
      return item
    }
    const select = document.createElement('select')
    select.setAttribute('aria-label', `What ${person.name} can do`)
    const usual = person.invited ? 'Remove the invitation' : person.given ? 'Same as everyone' : `${ROLE_NAMES[person.role]} (as everyone)`
    select.append(...GIVEN.map((role) => new Option(ROLE_NAMES[role], role)), new Option(usual, ''))
    select.value = person.given ? person.role : ''
    select.addEventListener('change', () => {
      give((select.value || null) as GivenRole | null)
      select.blur() // so that the list can show the answer
    })
    item.append(select)
    return item
  }
  const noAccount = (name: string) => setText('invite-result', `Nobody has the username ${name}. Ask them to create an account first.`)
  return { update, noAccount }
}

/** The round letter of a person, beside their name in full. */
export function faceOf(name: string): HTMLElement {
  const face = make('span', `face ${inkOf(name)}`)
  face.dataset.initial = initialOf(name)
  face.setAttribute('aria-hidden', 'true')
  return face
}

function noteFor(rule: Rule, guests: boolean): string {
  if (rule === 'invited') return 'Only people you invite or gave access to can open it.'
  if (rule === 'ask') return `New people appear in the list below, and see nothing until you let them in.${guests ? ' A guest can call themselves anything, so ask them if you are not sure.' : ''}`
  return guests ? 'Someone you gave "No access" could come back as a new guest. To keep people out, leave guests out or choose one of the last two.' : 'They have to sign in, so you see who opened it.'
}
