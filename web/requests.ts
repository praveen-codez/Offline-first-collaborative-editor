// Merge requests on the page: a line above the text for whoever has to do something about one, asking for one, and
// the list of past ones. The server checks every request again.
import { branchName, MAIN, type BranchId } from '../core/branches.ts'
import { LONGEST_REQUEST, type RequestInfo } from '../core/requests.ts'
import type { Ask } from '../core/room-messages.ts'
import { may } from '../core/roles.ts'
import type { Access } from './access.ts'
import { element, inkOf, make, setText, show } from './dom.ts'

const OUTCOMES = { merged: 'merged', declined: 'declined', withdrawn: 'withdrawn' } as const

export interface RequestsOptions {
  here: BranchId
  access: Access
  ask: (ask: Ask) => void
  /** Opens the Merge window for a branch, on the page of the branch it goes into. */
  review: (branch: BranchId) => void
}

export function requestsPanel({ here, access, ask, review }: RequestsOptions): { update: () => void } {
  const message = element<HTMLInputElement>('request-message')
  message.maxLength = LONGEST_REQUEST
  /** What each line shows now. A line stays as it is while that is the same, so a half typed answer is kept. */
  const lines = new Map<string, HTMLElement>()

  const button = (label: string, act: () => void, look = '') => {
    const made = make('button', look, label)
    made.setAttribute('type', 'button')
    made.addEventListener('click', act)
    return made
  }
  const parentOf = (branch: BranchId) => branchName(access.branches, access.branches.find(({ id }) => id === branch)?.parent ?? MAIN)
  const quoted = ({ message }: RequestInfo) => (message ? `: "${message}"` : '.')

  /** For the owner and co-owners. */
  function toDecide(request: RequestInfo, mayMerge: boolean): HTMLElement {
    const line = make('section')
    const text = make('p')
    text.append(make('strong', inkOf(request.by), request.by), ` asks to merge ${branchName(access.branches, request.branch)} into ${parentOf(request.branch)}${quoted(request)}`)
    line.append(text)
    if (mayMerge) line.append(button('Review', () => review(request.branch), 'main'))
    const refuse = button('Decline...', () => {
      const form = make('form', 'fields')
      const reason = document.createElement('input')
      reason.type = 'text'
      reason.maxLength = LONGEST_REQUEST
      reason.placeholder = 'Why? (optional)'
      reason.setAttribute('aria-label', 'Why you decline it')
      form.append(reason, make('button', '', 'Decline'))
      form.addEventListener('submit', (event) => {
        event.preventDefault()
        ask({ ask: 'decline', n: request.n, reason: reason.value })
      })
      refuse.replaceWith(form)
      reason.focus()
    })
    line.append(refuse)
    return line
  }
  /** For everyone else who has the branch open. */
  function aboutThis(request: RequestInfo): HTMLElement {
    const line = make('section')
    const who = request.yours ? 'You' : request.by
    line.append(make('p', '', `${who} asked to merge this branch into ${parentOf(here)}${quoted(request)} The owner or a co-owner will look at it. Changes made here until then are part of it.`))
    if (request.yours) line.append(button('Withdraw', () => ask({ ask: 'withdraw', n: request.n })))
    return line
  }

  const update = () => {
    const { state, role } = access
    const requests = state?.requests ?? []
    const online = !!state && access.online
    const settles = !!role && may(role, 'settle')
    const mayMerge = online && access.mayWrite && !!access.signer
    const wanted = new Map<string, () => HTMLElement>()
    for (const request of requests) {
      if (request.state !== 'open' || !online) continue
      const names = [branchName(access.branches, request.branch), parentOf(request.branch)]
      const key = JSON.stringify([request, names, settles, mayMerge])
      if (settles) wanted.set(key, () => toDecide(request, mayMerge))
      else if (request.branch === here) wanted.set(key, () => aboutThis(request))
    }
    const last = here === MAIN ? undefined : requests.filter(({ branch }) => branch === here).at(-1)
    if (last?.state === 'declined' && !access.isClosed) {
      wanted.set(JSON.stringify(last), () => {
        const line = make('section')
        line.append(make('p', '', `${last.decidedBy} declined the request to merge this branch${last.answer ? `: "${last.answer}"` : '.'} You can change it and ask again.`))
        return line
      })
    }
    // Lines that stay are not moved either, as that would take the cursor out of them.
    for (const [key, line] of lines) {
      if (wanted.has(key)) continue
      line.remove()
      lines.delete(key)
    }
    for (const [key, draw] of wanted) {
      if (lines.has(key)) continue
      const line = draw()
      lines.set(key, line)
      element('requests').append(line)
    }
    show('requests', lines.size > 0)

    const asked = requests.some(({ branch, state }) => branch === here && state === 'open')
    show('request', online && access.mayWrite && here !== MAIN && !mayMerge && !asked)
    setText('request-label', `Ask to merge into ${parentOf(here)}`)
    const past = requests.filter(({ state }) => state !== 'open').reverse()
    show('past-requests', past.length > 0)
    const key = JSON.stringify([past, access.branches.map(({ name }) => name)])
    const list = element('request-list')
    if (list.dataset.shown === key) return
    list.dataset.shown = key
    list.replaceChildren(
      ...past.map((request) => {
        const item = make('li')
        const about = make('div', 'about')
        about.append(make('strong', '', branchName(access.branches, request.branch)))
        about.append(make('span', 'details', `${request.by} asked${quoted(request)}`))
        const outcome = OUTCOMES[request.state as keyof typeof OUTCOMES]
        about.append(make('span', 'details', `${outcome} by ${request.decidedBy}${request.answer ? `: "${request.answer}"` : ''}`))
        item.append(about)
        return item
      }),
    )
  }

  element('request').addEventListener('submit', (event) => {
    event.preventDefault()
    ask({ ask: 'request', message: message.value })
    message.value = ''
    setText('branch-result', 'Sent. The owner and co-owners see it above the text.')
  })
  return { update }
}
