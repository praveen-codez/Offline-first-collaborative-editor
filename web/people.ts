// The "People" window: who owns the document, who may do what, and invitations. The server checks every request
// again, so hiding a control here is only for clarity.
import { canSettle, USERNAME, type Access as Rule, type Ask, type GivenRole, type PersonInfo, type Role } from '../core/roles.ts'
import type { Access } from './access.ts'
import { element, inkOf, make, setText, show } from './dom.ts'

export const ROLE_NAMES: Record<Role, string> = {
  owner: 'Owner',
  coowner: 'Co-owner',
  editor: 'Can edit',
  viewer: 'Can view',
  blocked: 'No access',
  waiting: 'Waiting to be let in',
  uninvited: 'Not invited',
  'guest-refused': 'Must sign in',
}
const GIVEN: GivenRole[] = ['coowner', 'editor', 'viewer', 'blocked']
const YOURS: Partial<Record<Role, string>> = {
  owner: 'You are the owner. You decide who can open and change this document, and you settle clashes.',
  coowner: 'You are a co-owner. You can edit, settle clashes, and accept or reject offline changes.',
  editor: 'You can edit this document.',
  viewer: 'You can read this document, but not change it.',
}

export function peoplePanel(access: Access, ask: (ask: Ask) => void, google: () => boolean): { update: () => void; noAccount: (name: string) => void } {
  const dialog = element<HTMLDialogElement>('people-window')
  const rule = element<HTMLSelectElement>('access-rule')
  const guests = element<HTMLInputElement>('access-guests')
  const protect = element<HTMLInputElement>('protect-main')
  const email = element<HTMLInputElement>('invite-email')
  const inviteRole = element<HTMLSelectElement>('invite-role')
  const setRules = () => ask({ ask: 'access', access: rule.value as Rule, guests: guests.checked })

  element('people-open').addEventListener('click', () => dialog.showModal())
  element('people-close').addEventListener('click', () => dialog.close())
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close() // outside the window
  })
  rule.addEventListener('change', setRules)
  guests.addEventListener('change', setRules)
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
    element('owner-name').className = owner ? inkOf(owner.name) : ''
    setText('owner-name', owner ? owner.name : 'Nobody')
    setText('owner-email', owner?.email ?? '')
    setText('your-role', owner ? (YOURS[you.role] ?? '') : 'This document has no owner, so anyone with the link can edit it and nobody can settle clashes or change these rules.')

    show('rules', isOwner)
    // Changing these while someone has the list open would close it.
    if (document.activeElement !== rule) rule.value = state.access
    guests.checked = state.guests
    protect.checked = state.protectedMain
    show('guests-row', google())
    setText('rules-note', noteFor(state.access, state.guests))
    show('invite', isOwner)

    const here = new Map(state.here.map((person) => [person.name, person] as const))
    const list = element('everyone')
    const everyone = canSettle(you.role) ? state.people : []
    show('everyone-part', canSettle(you.role))
    if (list.contains(document.activeElement) && document.activeElement instanceof HTMLSelectElement) return
    const order = (person: PersonInfo) => [person.role !== 'waiting', person.role !== 'owner', !person.given, person.name].join()
    list.replaceChildren(...[...everyone].sort((x, y) => (order(x) < order(y) ? -1 : 1)).map((person) => row(person, isOwner, here.has(person.name), you.id)))
  }

  function row(person: PersonInfo, mayChange: boolean, isHere: boolean, you: string | null): HTMLElement {
    const item = make('li')
    const about = make('div', 'about')
    about.append(make('strong', inkOf(person.name), person.name + (person.id === you ? ' (you)' : '')))
    const details = [person.invited ? 'invited, has not opened it yet' : (person.email ?? (person.guest ? 'guest' : '')), isHere ? 'here now' : ''].filter(Boolean)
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

function noteFor(rule: Rule, guests: boolean): string {
  if (rule === 'invited') return 'Only people you invite or gave access to can open it.'
  if (rule === 'ask') return 'New people appear in the list below, and see nothing until you let them in.'
  return guests ? 'Someone you gave "No access" could come back as a new guest. To keep people out, choose one of the last two.' : ''
}
