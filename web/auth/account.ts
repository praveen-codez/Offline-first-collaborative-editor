// The Account window: the name, the ways to sign in, and the devices. Whatever could lock somebody out or let a
// stranger in needs the current password as well, which the server checks.
import type { AccountInfo, OwnDocument, SecurityEvent, SessionInfo } from '../../core/account-messages.ts'
import { suggestUsername, USERNAME } from '../../core/roles.ts'
import { element, initialOf, inkOf, make, setText, show, useInks } from '../dom.ts'
import { onSend, showCodes, valueOf } from './forms.ts'
import { explain, type Session } from './session.ts'

export interface AccountOptions {
  session: Session
  place: () => string | null
  onRenamed: (name: string) => void
}

const EVENTS: Record<SecurityEvent, string> = {
  'signed-in': 'Signed in',
  password: 'Password set or changed',
  recovered: 'Password reset with a recovery code',
  username: 'Username changed',
  email: 'Email address changed',
  'google-added': 'Google added',
  'google-removed': 'Google removed',
  codes: 'New recovery codes made',
  leaving: 'Account deletion asked for',
  kept: 'Account deletion cancelled',
}

/** Returns what opens it, with a line to show first. */
export function accountWindow({ session, place, onRenamed }: AccountOptions): (note?: string) => void {
  const dialog = element<HTMLDialogElement>('account-window')
  let info: AccountInfo | null = null

  const part = (name: 'password' | 'codes' | 'google' | 'email') => {
    const holder = element(`way-${name}`)
    return { form: holder.querySelector('form')!, state: holder.querySelector('summary span')!, button: holder.querySelector<HTMLElement>('.main')! }
  }
  const [password, codes, google, email] = [part('password'), part('codes'), part('google'), part('email')]
  /** Null if they have no password. A visit to Google a few minutes ago then counts. */
  const current = (name: string): string | null => (info?.password ? valueOf(`current-for-${name}`) : null)

  const tabs = [...dialog.querySelectorAll<HTMLButtonElement>('[data-tab]')]
  const openTab = (name: string) => {
    for (const tab of tabs) tab.setAttribute('aria-pressed', `${tab.dataset.tab === name}`)
    for (const panel of dialog.querySelectorAll<HTMLElement>('[data-panel]')) panel.hidden = panel.dataset.panel !== name
  }
  for (const tab of tabs) tab.addEventListener('click', () => openTab(tab.dataset.tab!))

  const usernameField = element<HTMLInputElement>('account-username')
  const typedUsername = () => usernameField.value.trim().toLowerCase()
  /** The password is asked for only when a username that signs them in is about to change. */
  const askPassword = () => {
    const field = element('profile-form').querySelector<HTMLElement>('.current')!
    const needed = !!info?.password && typedUsername() !== (info.username ?? '')
    field.hidden = !needed
    field.querySelector('input')!.required = needed
  }
  let waiting = 0
  /** Says whether the typed username is free, once typing pauses, and what changing it means. */
  const checkName = () => {
    clearTimeout(waiting)
    const typed = typedUsername()
    const old = info?.username
    const changed = !!typed && typed !== (old ?? '')
    const status = element('username-status')
    status.textContent = ''
    status.className = ''
    show('rename-warning', changed && !!old)
    if (old) setText('rename-warning', `@${old} stays reserved for you, so nobody else can take it. After 3 changes you have to wait 30 days.`)
    if (!changed || !USERNAME.test(typed)) return
    waiting = window.setTimeout(async () => {
      const answer = await session.checkUsername(typed).catch(() => null) // saving checks again
      if (!answer || typed !== typedUsername()) return
      status.textContent = answer.free ? `@${typed} is available.` : `@${typed} is taken.`
      status.className = answer.free ? 'free' : 'taken'
    }, 400)
  }
  usernameField.addEventListener('input', () => {
    askPassword()
    checkName()
  })

  /** What would make it harder to lose the account. Each line opens the part that does it. */
  const advise = ({ password, codes, google }: AccountInfo) => {
    const advice: [part: string, text: string][] = []
    if (!password) advice.push(['password', 'Add a password, so that you can sign in without Google.'])
    if (password && codes < 3) advice.push(['codes', `Make new recovery codes. You have ${codes} left.`])
    if (password && !google && session.account.google) advice.push(['google', 'Add Google, as a second way to sign in.'])
    show('checklist', advice.length > 0)
    element('checklist').querySelector('ul')!.replaceChildren(
      ...advice.map(([part, text]) => {
        const button = make('button', '', text)
        button.setAttribute('type', 'button')
        button.addEventListener('click', () => {
          const way = element<HTMLDetailsElement>(`way-${part}`)
          way.open = true
          way.querySelector('summary')!.focus()
        })
        const item = make('li')
        item.append(button)
        return item
      }),
    )
  }

  element('copy-username').addEventListener('click', () => {
    const button = element('copy-username')
    navigator.clipboard.writeText(info?.username ?? '').then(
      () => (button.textContent = 'Copied'),
      () => (button.textContent = 'Could not copy'),
    )
  })

  /** Asks the server for everything again. */
  const load = async () => {
    try {
      info = await session.info()
    } catch (error) {
      info = null
      setText('account-note', explain(error))
    }
    show('account-parts', !!info)
    if (!info) return
    const { username, codes: left, sessions } = info
    element<HTMLInputElement>('account-name').value = info.name
    if (info.ink !== null) useInks({ [info.name]: info.ink })
    element('profile-face').className = inkOf(info.name)
    element('inks').querySelector<HTMLInputElement>(`[value="${info.ink ?? ''}"]`)!.checked = true
    listDocuments(info)
    showSafety(info)
    setText('profile-face', initialOf(info.name))
    setText('profile-name', info.name)
    setText('profile-username', username ? `@${username}` : 'No username yet')
    element('profile-username').classList.toggle('missing', !username)
    show('copy-username', !!username)
    setText('copy-username', 'Copy username')
    // Without one, a suggestion is filled in. It is theirs only once saved.
    const suggestion = username ? '' : suggestUsername(info.name)
    usernameField.value = username ?? suggestion
    usernameField.required = !!username
    setText('account-username-hint', !username ? (suggestion ? 'A suggestion, not saved yet. Save it so that people can invite you by it.' : 'Choose one, so that people can invite you to their documents by it.') : info.password ? 'People can invite you by it, and you sign in with it.' : 'People can invite you by it.')
    password.state.textContent = info.password ? `for ${username}` : 'None'
    show('change-username-part', !username)
    element<HTMLInputElement>('change-username').required = !username
    show('way-codes', info.password)
    codes.state.textContent = `${left} left`
    show('way-google', !!info.google || session.account.google)
    google.state.textContent = info.google ?? 'Not added'
    google.button.textContent = info.google ? 'Remove Google' : 'Add Google'
    email.state.textContent = info.email ?? 'None'
    element<HTMLInputElement>('change-email').value = info.email ?? ''
    for (const field of dialog.querySelectorAll<HTMLElement>('#ways .current, #delete .current')) {
      field.hidden = !info.password
      field.querySelector('input')!.required = info.password
    }
    askPassword()
    checkName()
    advise(info)
    element('sessions').replaceChildren(...sessions.map(row))
    show('sign-out-others', sessions.length > 1)
  }

  const linkTo = ({ document: id, title }: OwnDocument) => {
    const link = make('a', '', title || 'Untitled document')
    link.setAttribute('href', `#${id}`)
    link.addEventListener('click', () => dialog.close())
    return link
  }
  const listDocuments = ({ username, name, owned, shared }: AccountInfo) => {
    element('shared-list').replaceChildren(
      ...shared.map((one) => {
        const item = make('li')
        const about = make('div', 'about')
        about.append(linkTo(one), make('span', 'details', `${one.owner ? `From ${one.owner}. ` : ''}You can ${one.role === 'viewer' ? 'view' : one.role === 'suggester' ? 'suggest changes to' : 'edit'} it.`))
        item.append(about)
        return item
      }),
    )
    show('shared-none', !shared.length)
    element('owned-list').replaceChildren(
      ...(owned.length ? owned.map((one) => {
        const item = make('li')
        item.append(linkTo(one))
        return item
      }) : [make('li', '', 'None found.')]),
    )
    dialog.querySelector('label[for=delete-confirm]')!.textContent = `Type ${username ?? name} to confirm`
  }

  const showSafety = ({ idleDays, leaving, events }: AccountInfo) => {
    element<HTMLSelectElement>('idle-days').value = `${idleDays}`
    show('leaving', leaving !== null)
    show('delete-account-form', leaving === null)
    if (leaving !== null) element('leaving').querySelector('p')!.textContent = `Your account will be deleted on ${new Date(leaving).toLocaleDateString(undefined, { dateStyle: 'long' })}.`
    element('events').replaceChildren(
      ...events.map(({ what, device, at }) => {
        const item = make('li')
        const about = make('div', 'about')
        about.append(make('strong', '', EVENTS[what]), make('span', 'details', `${device}, ${new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`))
        item.append(about)
        return item
      }),
    )
  }

  const row = ({ id, device, made, used, current }: SessionInfo) => {
    const item = make('li')
    const about = make('div', 'about')
    const day = (time: number) => new Date(time).toLocaleDateString(undefined, { dateStyle: 'medium' })
    about.append(make('strong', '', device), make('span', 'details', `${current ? 'This device. ' : ''}Signed in on ${day(made)}, last used on ${day(used)}`))
    item.className = /iPhone|iPad|Android/.test(device) ? 'phone' : 'computer'
    item.append(about)
    if (!current) {
      const button = make('button', '', 'Sign out')
      button.setAttribute('type', 'button')
      button.setAttribute('aria-label', `Sign out ${device}`)
      button.addEventListener('click', () => void change(session.endSession(id)))
      item.append(button)
    }
    return item
  }
  const change = (done: Promise<unknown>) => done.catch((error: unknown) => setText('account-note', explain(error))).then(load)

  element('account-close').addEventListener('click', () => dialog.close())
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close() // outside the window
  })
  dialog.addEventListener('close', () => {
    clearTimeout(waiting)
    element('new-codes').replaceChildren()
    for (const input of dialog.querySelectorAll<HTMLInputElement>('input:not([type=radio])')) input.value = ''
    for (const line of dialog.querySelectorAll('.problem')) line.textContent = ''
    for (const way of dialog.querySelectorAll('details')) way.open = false
  })

  onSend(element('profile-form'), async () => {
    const name = valueOf('account-name').trim()
    const before = info?.username ?? null
    const username = typedUsername()
    const newUsername = !!username && username !== before
    // The username first: it is the one that can be refused, and then nothing is saved.
    if (newUsername) await session.setUsername(username, current('username'))
    const chosen = element('inks').querySelector<HTMLInputElement>(':checked')!.value
    const ink = chosen === '' ? null : Number(chosen)
    const recoloured = ink !== info?.ink
    if (recoloured) await session.setInk(ink)
    if (name !== info?.name) {
      await session.rename(name)
    }
    // The page starts again, so that the new name or colour is used everywhere.
    if (name !== info?.name || recoloured) onRenamed(session.account.user!.name)
    await load()
    if (!newUsername) return 'Saved.'
    return info?.password && before ? 'Saved. From now on, sign in with the new username.' : 'Saved. People can invite you by it.'
  })
  onSend(password.form, async () => {
    const result = await session.setPassword({ password: valueOf('change-password'), current: current('password'), ...(!info?.username && { username: valueOf('change-username') }) })
    await load()
    if (!result.codes) return 'Your password is changed. Every other device is signed out.'
    // The first password. The codes are shown where they can be made again.
    await session.refresh()
    showCodes(element('new-codes'), result.codes, info!.username!)
    element<HTMLDetailsElement>('way-codes').open = true
    return 'You can now sign in with your username too. Save the recovery codes.'
  })
  onSend(codes.form, async () => {
    const made = await session.renewCodes(current('codes'))
    await load()
    showCodes(element('new-codes'), made, info!.username!)
    return 'These are shown only now. Save them.'
  })
  onSend(google.form, async () => {
    if (!info?.google) {
      location.href = await session.addGoogle(current('google'), place())
      return 'Going to Google...'
    }
    await session.removeGoogle(current('google'))
    await session.refresh()
    await load()
    return 'Google no longer signs you in here.'
  })
  onSend(email.form, async () => {
    await session.setEmail(valueOf('change-email'), current('email'))
    await load()
    return 'Saved.'
  })
  onSend(element('delete-account-form'), async () => {
    await session.deleteAccount(valueOf('delete-confirm'), current('delete'))
    await load()
  })
  element('keep-account').addEventListener('click', () => void change(session.keepAccount()))
  element('idle-days').addEventListener('change', () => void change(session.setIdle(Number(valueOf('idle-days')))))
  element('sign-out-others').addEventListener('click', () => void change(session.signOutOthers()))

  return (note = '') => {
    setText('account-note', note)
    openTab(note ? 'signin' : 'profile') // a note is about a way to sign in
    show('account-parts', false)
    dialog.showModal()
    void load()
  }
}
