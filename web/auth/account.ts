// The Account window: the name, the ways to sign in, and the devices. Whatever could lock somebody out or let a
// stranger in needs the current password as well, which the server checks.
import type { AccountInfo, SessionInfo } from '../../core/account-messages.ts'
import { element, make, setText, show } from '../dom.ts'
import { onSend, showCodes, valueOf } from './forms.ts'
import { explain, type Session } from './session.ts'

export interface AccountOptions {
  session: Session
  place: () => string | null
  onRenamed: (name: string) => void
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
    element<HTMLInputElement>('account-username').value = username ?? ''
    setText('account-username-hint', !username ? 'Choose one, so that people can invite you to their documents by it.' : info.password ? 'People can invite you by it, and you sign in with it.' : 'People can invite you by it.')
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
    for (const field of dialog.querySelectorAll<HTMLElement>('.current')) {
      field.hidden = !info.password
      field.querySelector('input')!.required = info.password
    }
    element('sessions').replaceChildren(...sessions.map(row))
    show('sign-out-others', sessions.length > 1)
  }

  const row = ({ id, device, made, used, current }: SessionInfo) => {
    const item = make('li')
    const about = make('div', 'about')
    const day = (time: number) => new Date(time).toLocaleDateString(undefined, { dateStyle: 'medium' })
    about.append(make('strong', '', device), make('span', 'details', current ? 'This device' : `Signed in on ${day(made)}, last used on ${day(used)}`))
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
    element('new-codes').replaceChildren()
    for (const input of dialog.querySelectorAll<HTMLInputElement>('input')) input.value = ''
    for (const line of dialog.querySelectorAll('.problem')) line.textContent = ''
    for (const way of dialog.querySelectorAll('details')) way.open = false
  })

  onSend(element('name-form'), async () => {
    const name = valueOf('account-name').trim()
    await session.rename(name)
    onRenamed(session.account.user!.name)
  })
  onSend(element('username-form'), async () => {
    const before = info?.username
    await session.setUsername(valueOf('account-username'), current('username'))
    await load()
    if (info?.username === before) return ''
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
  element('sign-out-others').addEventListener('click', () => void change(session.signOutOthers()))

  return (note = '') => {
    setText('account-note', note)
    show('account-parts', false)
    dialog.showModal()
    void load()
  }
}
