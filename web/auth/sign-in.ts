// The window for coming in: signing in, making an account, a forgotten password, the first recovery codes, and the
// question whether an older account is theirs. It shows one of them at a time.
import { element, setText, show } from '../dom.ts'
import { onSend, revealers, showCodes, valueOf, attempt } from './forms.ts'
import type { Session } from './session.ts'

export type View = 'enter' | 'create' | 'recover' | 'codes' | 'join'
const TITLES: Record<View, string> = {
  enter: 'Sign in',
  create: 'Create an account',
  recover: 'Forgot your password?',
  codes: 'Save your recovery codes',
  join: 'Is this account yours?',
}

export interface SignInOptions {
  session: Session
  /** The document to come back to from Google. */
  place: () => string | null
  /** They are signed in now. */
  onEntered: () => void
}

export function signInWindow({ session, place, onEntered }: SignInOptions): (view: View) => void {
  const dialog = element<HTMLDialogElement>('sign-in-window')
  let view: View = 'enter'
  revealers()

  const open = (next: View): void => {
    view = next
    setText('sign-in-title', TITLES[view])
    for (const part of dialog.querySelectorAll<HTMLElement>('[data-view]')) part.hidden = !part.dataset.view!.split(' ').includes(view)
    element('to-enter').setAttribute('aria-pressed', `${view === 'enter'}`)
    element('to-create').setAttribute('aria-pressed', `${view === 'create'}`)
    show('window-google', session.account.google)
    show('sign-in-close', view !== 'codes')
    element<HTMLAnchorElement>('window-google-link').href = session.googleLink(place())
    if (!dialog.open) dialog.showModal()
    // The first empty field: a name that was typed before stays.
    const fields = [...dialog.querySelectorAll<HTMLInputElement>('form:not([hidden]) input')]
    ;(fields.find((field) => !field.value) ?? fields[0])?.focus()
  }

  element('to-enter').addEventListener('click', () => open('enter'))
  element('to-create').addEventListener('click', () => open('create'))
  element('sign-in-close').addEventListener('click', () => dialog.close())
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog && view !== 'codes') dialog.close() // outside the window
  })
  // Codes are shown only once, so nothing but the button closes them.
  dialog.addEventListener('keydown', (event) => event.key === 'Escape' && view === 'codes' && event.preventDefault())
  dialog.addEventListener('cancel', (event) => view === 'codes' && event.preventDefault())
  dialog.addEventListener('close', () => setText('enter-note', ''))

  onSend(element('enter-form'), async () => {
    await session.signIn(valueOf('login'), valueOf('login-password'))
    onEntered()
  })
  onSend(element('create-form'), async () => {
    const codes = await session.signUp(valueOf('new-username'), valueOf('new-password'), valueOf('new-email'))
    showCodes(element('first-codes'), codes, session.account.user!.username!)
    open('codes')
  })
  element('codes-saved').addEventListener('change', (event) => {
    element<HTMLButtonElement>('codes-done').disabled = !(event.target as HTMLInputElement).checked
  })
  element('codes-done').addEventListener('click', onEntered)

  element('forgot').addEventListener('click', () => {
    element<HTMLInputElement>('recover-login').value ||= valueOf('login')
    open('recover')
  })
  element('recover-back').addEventListener('click', () => open('enter'))
  onSend(element('recover-form'), async () => {
    const login = valueOf('recover-login')
    await session.recover(login, valueOf('recover-code'), valueOf('recover-password'))
    element<HTMLInputElement>('recover-code').value = ''
    element<HTMLInputElement>('login').value = login
    setText('enter-note', 'Your password is changed, and that code is used up. Sign in with the new password.')
    open('enter')
  })

  const join = async (password: string | null) => {
    await session.join(password)
    onEntered()
  }
  onSend(element('join-form'), () => join(valueOf('join-password')))
  element('join-apart').addEventListener('click', () => void attempt(element('join-form'), () => join(null)))

  return (next) => {
    if (next !== 'join') return open(next)
    // They come from Google. The server knows for ten minutes what the question was.
    void session.joinInfo().catch(() => null).then((info) => {
      if (!info) return open('enter')
      setText('join-who', `An account named ${info.username} already uses ${info.email}. Is it yours?`)
      open('join')
    })
  }
}
