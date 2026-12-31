// The bell: what this account should know, and the browser's own notifications for it. It asks the server for
// nothing itself. web/main.ts hands it each answer, and `check` asks for a new one.
import type { Alerts } from '../core/account-messages.ts'
import type { Session } from './auth/session.ts'
import { element, make, setText, show } from './dom.ts'
import { localStore } from './store.ts'

const EVERY = 2 * 60_000 // ms
const ON = 'notify' // 'yes' if this device may show them
const OFF = 'notify-off:' // kinds that were switched off
const TOLD = 'notified' // what has been seen or shown already, so that nothing is said twice
const KINDS = ['shared', 'sign-in'] as const
type Kind = (typeof KINDS)[number] | 'leaving'

interface News {
  key: string
  kind: Kind
  text: string
  actions: [label: string, act: () => Promise<unknown> | void][]
}

export interface BellOptions {
  session: Session
  check: () => void
  openAccount: () => void
}

export function notificationBell({ session, check, openAccount }: BellOptions): { show: (alerts: Alerts) => void } {
  const menu = element('bell-menu')
  const bells = [...document.querySelectorAll<HTMLButtonElement>('.bell')]
  const allow = element<HTMLInputElement>('notify-on')
  const supported = 'Notification' in window
  let drawn = ''

  const open = (document: string) => session.sawShare(document).then(() => location.assign(`#${document}`))
  const newsOf = ({ signIn, leaving, shared }: Alerts): News[] => {
    const day = (time: number) => new Date(time).toLocaleDateString(undefined, { dateStyle: 'medium' })
    const news: News[] = []
    if (leaving !== null) news.push({ key: `leaving:${leaving}`, kind: 'leaving', text: `Your account will be deleted on ${day(leaving)}.`, actions: [['Keep my account', () => session.keepAccount()]] })
    if (signIn) news.push({ key: `sign-in:${signIn.id}`, kind: 'sign-in', text: `${signIn.device} signed in to your account on ${day(signIn.at)}.`, actions: [['That was me', () => session.sawSignIns()], ['See devices', () => openAccount()]] })
    for (const one of shared) {
      news.push({ key: `shared:${one.document}`, kind: 'shared', text: `${one.owner || 'Somebody'} shared "${one.title || 'Untitled document'}" with you.`, actions: [['Open', () => open(one.document)], ['Dismiss', () => session.sawShare(one.document)]] })
    }
    return news
  }

  function draw(news: News[]): void {
    for (const bell of bells) {
      bell.hidden = false
      if (news.length) bell.dataset.count = `${news.length}`
      else delete bell.dataset.count
      bell.setAttribute('aria-label', news.length ? `Notifications, ${news.length}` : 'Notifications')
    }
    // Drawn again only if something changed, or a button with the focus would be replaced every two minutes.
    const now = JSON.stringify(news.map(({ key, text }) => [key, text]))
    if (now === drawn) return
    drawn = now
    element('bell-list').replaceChildren(...news.map(({ text, actions }) => {
      const row = make('li')
      const buttons = make('div', 'buttons')
      for (const [label, act] of actions) {
        const button = make('button', '', label)
        button.setAttribute('type', 'button')
        button.addEventListener('click', () => {
          setText('bell-problem', '')
          Promise.resolve(act()).then(check, () => setText('bell-problem', 'The server could not be reached. Try again.'))
        })
        buttons.append(button)
      }
      row.append(make('p', '', text), buttons)
      return row
    }))
    show('bell-none', !news.length)
  }

  /** Outside the page too, but only while nobody is looking at it: otherwise the bell is enough. */
  function tell(news: News[]): void {
    const told = new Set(JSON.parse(localStore.getItem(TOLD) ?? '[]') as string[])
    const fresh = news.filter(({ key }) => !told.has(key))
    if (!fresh.length) return
    localStore.setItem(TOLD, JSON.stringify([...told, ...fresh.map(({ key }) => key)].slice(-100)))
    if (!allowed() || (!document.hidden && document.hasFocus())) return
    for (const { key, kind, text, actions } of fresh) {
      if (localStore.getItem(OFF + kind)) continue
      const options = { body: text, tag: key, icon: '/icon-192.png' }
      try {
        const popup = new Notification('Variorum', options)
        popup.onclick = () => {
          window.focus()
          if (kind === 'shared') void actions[0]![1]()
          popup.close()
        }
      } catch {
        // Phones only let the app's service worker show one.
        void navigator.serviceWorker?.getRegistration().then((worker) => worker?.showNotification('Variorum', options))
      }
    }
  }

  const allowed = () => supported && Notification.permission === 'granted' && localStore.getItem(ON) === 'yes'

  allow.checked = allowed()
  allow.disabled = !supported
  if (!supported) setText('notify-problem', 'This browser cannot show them. On an iPhone, install the app first.')
  allow.addEventListener('change', () => {
    setText('notify-problem', '')
    if (!allow.checked) return localStore.removeItem(ON)
    void Notification.requestPermission().then((answer) => {
      if (answer === 'granted') return localStore.setItem(ON, 'yes')
      allow.checked = false
      setText('notify-problem', 'The browser does not allow notifications from this site. Change that in the browser settings.')
    })
  })
  for (const kind of KINDS) {
    const box = element<HTMLInputElement>(`notify-${kind}`)
    box.checked = !localStore.getItem(OFF + kind)
    box.addEventListener('change', () => (box.checked ? localStore.removeItem(OFF + kind) : localStore.setItem(OFF + kind, 'yes')))
  }

  for (const bell of bells) {
    // Before the browser opens the menu, put it below the bell that was pressed.
    bell.addEventListener('click', () => {
      const { bottom, right } = bell.getBoundingClientRect()
      menu.style.inset = `${bottom + 6}px ${Math.max(8, document.documentElement.clientWidth - right)}px auto auto`
    })
  }

  const again = () => {
    if (session.signedIn && navigator.onLine) check()
  }
  setInterval(again, EVERY)
  document.addEventListener('visibilitychange', () => !document.hidden && again())

  return {
    show(alerts) {
      const news = newsOf(alerts)
      draw(news)
      tell(news)
    },
  }
}
