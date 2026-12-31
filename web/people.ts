// The "People" window: who owns the document, who may do what, invitations, the activity log, and for the owner
// giving it away or deleting it. The server checks every request again, so hiding a control here is only for clarity.
import type { Ask, Happening, InviteAnswer, PersonInfo, RoomState } from '../core/room-messages.ts'
import { isTitleOf, titleOf, UNTITLED } from '../core/title.ts'
import { may, USERNAME, type GivenRole, type LinkAccess as Rule, type Role } from '../core/roles.ts'
import type { Access } from './access.ts'
import { activityRows } from './activity.ts'
import { shareLinks } from './share-links.ts'
import { element, initialOf, inkOf, make, setText, show } from './dom.ts'

export const ROLE_NAMES: Record<Role, string> = {
  owner: 'Owner',
  coowner: 'Co-owner',
  editor: 'Can edit',
  suggester: 'Can suggest',
  viewer: 'Can view',
  blocked: 'No access',
  waiting: 'Waiting to be let in',
  uninvited: 'Not invited',
  'guest-refused': 'Must sign in',
  gone: 'Deleted',
}
const GIVEN: GivenRole[] = ['coowner', 'editor', 'suggester', 'viewer', 'blocked']
const YOURS: Partial<Record<Role, string>> = {
  owner: 'You are the owner. You decide who can open and change this document, and you settle clashes.',
  coowner: 'You are a co-owner. You can edit, settle clashes, and accept or reject offline changes.',
  editor: 'You can edit this document.',
  suggester: 'You can suggest changes to this document. The owner or a co-owner decides what goes in.',
  viewer: 'You can read this document, but not change it.',
}

/** `text` gives the text of main, whose title the owner types to delete the document. Null on another branch. */
export function peoplePanel(access: Access, ask: (ask: Ask) => void, text: () => string | null): { update: () => void; invited: (answer: InviteAnswer) => void; activity: (log: Happening[]) => void } {
  const dialog = element<HTMLDialogElement>('people-window')
  const rule = element<HTMLSelectElement>('access-rule')
  const guests = element<HTMLInputElement>('access-guests')
  const protect = element<HTMLInputElement>('protect-main')
  const email = element<HTMLInputElement>('invite-email')
  const inviteRole = element<HTMLSelectElement>('invite-role')
  const heir = element<HTMLSelectElement>('transfer-to')
  const typedTitle = element<HTMLInputElement>('delete-title')
  let askedFor: RoomState | null = null // the state the log was last asked for
  let handingTo: string | null = null // the person chosen, once more to confirm
  const showLinks = shareLinks(ask)

  /** The log changes only with the state, so it is asked for once for each, and only while somebody looks. */
  const askForLog = () => {
    const { state } = access
    if (!dialog.open || !state || !may(state.you.role, 'settle') || state === askedFor) return
    askedFor = state
    ask({ ask: 'activity' })
  }
  element('people-open').addEventListener('click', () => {
    dialog.showModal()
    askedFor = null
    askForLog()
  })
  element('people-close').addEventListener('click', () => dialog.close())
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close() // outside the window
  })
  // Each rule on its own: news from the server between two choices could have put the other one back.
  rule.addEventListener('change', () => ask({ ask: 'access', access: rule.value as Rule }))
  guests.addEventListener('change', () => ask({ ask: 'guests', on: guests.checked }))
  protect.addEventListener('change', () => ask({ ask: 'protect', on: protect.checked }))
  const add = element('invite').querySelector<HTMLButtonElement>('button[type=submit]')!
  const copy = element('invite-copy')
  let asked: { who: string; role: GivenRole; timer: ReturnType<typeof setTimeout> } | null = null
  /** Ends the wait for an answer, and says what there is to say. */
  const answered = (message: string, ok = false) => {
    if (asked) clearTimeout(asked.timer)
    asked = null
    add.disabled = false
    setText('invite-result', message)
    show('invite-copy', ok)
    setText('invite-copy', 'Copy link')
  }
  element('invite').addEventListener('submit', (event) => {
    event.preventDefault()
    if (asked) return
    const address = email.value.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+$/.test(address) && !USERNAME.test(address)) return answered('Type a username or an email address.')
    const role = inviteRole.value as GivenRole
    answered('Checking...')
    add.disabled = true
    asked = { who: address, role, timer: setTimeout(() => answered('No answer. Check your connection and try again.'), 10_000) }
    ask({ ask: 'invite', email: address, role })
  })
  /** The server's answer. The name stays in the box unless it worked. */
  const invited = ({ who, outcome }: InviteAnswer) => {
    if (asked?.who !== who) return
    const can = { editor: 'edit', suggester: 'suggest changes', viewer: 'view', coowner: 'settle clashes as a co-owner', blocked: 'not open this' }[asked.role]
    const google = who.includes('@') ? ' with Google, using this address' : ''
    if (outcome === 'added' || outcome === 'changed') {
      email.value = ''
      const done = outcome === 'changed' ? `Role changed: ${who} can ${can}.` : `${who} can ${can} after signing in${google}.`
      return answered(`${done} Nothing is sent to them, so send them the link.`, true)
    }
    answered({
      owner: 'You already own this document.',
      unknown: `Nobody has the username ${who}. Ask them to create an account first.`,
      full: 'The list of people is full. Remove someone first.',
      many: 'Too many names in a short time. Wait 15 minutes and try again.',
    }[outcome])
  }
  copy.addEventListener('click', () => {
    const link = new URL(location.href)
    link.searchParams.delete('device') // it only means something in this browser
    link.hash = link.hash.split('/')[0]! // main, whichever branch is open
    navigator.clipboard.writeText(link.href).then(
      () => setText('invite-copy', 'Link copied'),
      () => prompt('Copy this link:', link.href), // the browser refused
    )
  })

  heir.addEventListener('change', () => confirmHanding(null))
  element('transfer').addEventListener('submit', (event) => {
    event.preventDefault()
    if (!heir.value) return
    if (handingTo !== heir.value) return confirmHanding(heir.value)
    ask({ ask: 'transfer', id: heir.value })
    confirmHanding(null)
  })
  /** Giving a document away cannot be undone by the one who gives it, so the button asks once more. */
  function confirmHanding(id: string | null): void {
    handingTo = id
    const name = access.state?.people.find((person) => person.id === id)?.name ?? ''
    setText('transfer-button', id ? `Yes, make ${name} the owner` : 'Make them the owner')
    setText('transfer-note', id ? `${name} becomes the only owner, and you a co-owner. Only ${name} can give it back.` : 'They have to have an account.')
  }

  const typedRight = () => {
    const main = text()
    return main !== null && isTitleOf(typedTitle.value, main)
  }
  typedTitle.addEventListener('input', () => {
    element<HTMLButtonElement>('delete-button').disabled = !typedRight()
  })
  element('delete-form').addEventListener('submit', (event) => {
    event.preventDefault()
    if (!typedRight()) return
    ask({ ask: 'delete', title: typedTitle.value })
    typedTitle.value = ''
    element<HTMLButtonElement>('delete-button').disabled = true
    dialog.close()
  })

  const update = () => {
    const { state } = access
    show('people-offline', !state)
    show('people-online', !!state)
    showWaiting(state)
    if (!state) return
    askForLog()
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
    showLinks(state)
    show('activity-part', may(you.role, 'settle'))
    showHandOver(state, isOwner)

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
      for (const [label, role] of [['Let them edit', 'editor'], ['Let them suggest', 'suggester'], ['Let them view', 'viewer'], ['Refuse', 'blocked']] as const) {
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
  /** For the owner: the people with an account who could take over, and deleting. Not while it is deleted already. */
  function showHandOver(state: RoomState, isOwner: boolean): void {
    show('hand-over', isOwner && state.deleted === null)
    if (!isOwner) return
    const heirs = state.people.filter(({ guest, invited, role }) => !guest && !invited && ['coowner', 'editor', 'suggester', 'viewer'].includes(role))
    const key = JSON.stringify(heirs.map(({ id, name }) => [id, name]))
    if (heir.dataset.shown !== key && document.activeElement !== heir) {
      heir.dataset.shown = key
      const chosen = heir.value
      heir.replaceChildren(new Option('Choose someone', ''), ...heirs.map(({ id, name, username, email }) => new Option(`${name} (${email ?? username})`, id)))
      heir.value = heirs.some(({ id }) => id === chosen) ? chosen : ''
      if (heir.value !== handingTo) confirmHanding(null)
    }
    const main = text()
    show('delete-form', main !== null)
    show('delete-elsewhere', main === null)
    setText('delete-name', main === null ? '' : titleOf(main) || UNTITLED)
    element<HTMLButtonElement>('delete-button').disabled = !typedRight()
  }

  /** The People button says how many wait to be let in, for the owner, who can let them in. */
  function showWaiting(state: RoomState | null): void {
    const button = element('people-open')
    const waiting = state?.you.role === 'owner' ? state.people.filter(({ role }) => role === 'waiting').length : 0
    if (button.dataset.count === String(waiting || '')) return
    if (waiting) button.dataset.count = String(waiting)
    else delete button.dataset.count
    button.setAttribute('aria-label', waiting ? `People, ${waiting} waiting to be let in` : 'People')
  }

  const activity = (log: Happening[]) => {
    element('activity').replaceChildren(...activityRows(log))
    setText('activity-empty', log.length ? '' : 'Nothing yet.')
  }
  return { update, invited, activity }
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
