// What the forms of the sign-in window and the Account window share.
import { element, make } from '../dom.ts'
import { explain } from './session.ts'

export const valueOf = (id: string): string => element<HTMLInputElement>(id).value

/** Runs `act` when a form is sent, once at a time. It may return a line to show; if it fails, the reason is shown. */
export function onSend(form: HTMLFormElement, act: () => Promise<string | void>): void {
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    void attempt(form, act)
  })
}
export async function attempt(form: HTMLFormElement, act: () => Promise<string | void>): Promise<void> {
  const line = form.querySelector('.problem')!
  const buttons = form.querySelectorAll('button')
  line.textContent = ''
  line.classList.remove('fine')
  for (const button of buttons) button.disabled = true
  try {
    line.textContent = (await act()) ?? ''
    line.classList.add('fine')
    for (const input of form.querySelectorAll<HTMLInputElement>('[type=password], .secret input')) input.value = ''
  } catch (error) {
    line.textContent = explain(error)
  } finally {
    for (const button of buttons) button.disabled = false
  }
}

/** Every "Show" button beside a password. */
export function revealers(): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>('.reveal')) {
    const input = element<HTMLInputElement>(button.getAttribute('aria-controls')!)
    const set = (shown: boolean) => {
      input.type = shown ? 'text' : 'password'
      button.textContent = shown ? 'Hide' : 'Show'
      button.setAttribute('aria-pressed', `${shown}`)
    }
    button.addEventListener('click', () => set(input.type === 'password'))
    input.form?.addEventListener('submit', () => set(false)) // so that the browser offers to save it
  }
}

/** The recovery codes, with two ways to keep them. */
export function showCodes(holder: HTMLElement, codes: readonly string[], login: string): void {
  const text = `Recovery codes for ${login} on ${location.host}\nEach one works once, in place of a forgotten password.\n\n${codes.join('\n')}\n`
  const list = make('ol', 'codes')
  list.append(...codes.map((code) => make('li', '', code)))
  const copy = make('button', 'copy', 'Copy')
  copy.setAttribute('type', 'button')
  copy.addEventListener('click', () => {
    navigator.clipboard.writeText(text).then(
      () => (copy.textContent = 'Copied'),
      () => (copy.textContent = 'The browser refused. Download them.'),
    )
  })
  const download = document.createElement('a')
  download.className = 'button download'
  download.textContent = 'Download'
  download.download = 'variorum-recovery-codes.txt'
  download.href = `data:text/plain;charset=utf-8,${encodeURIComponent(text)}`
  const buttons = make('div', 'buttons')
  buttons.append(copy, download)
  holder.replaceChildren(list, buttons)
}
