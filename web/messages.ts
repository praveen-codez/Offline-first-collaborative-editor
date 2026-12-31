// The messages above the text: why someone cannot type, what became of their offline changes, and for the owner,
// people who ask to be let in and offline changes that wait for a decision.
import type * as Y from 'yjs'
import { MAIN, branchName, cleanBranchName, placeOf, type BranchId } from '../core/branches.ts'
import { textOf } from '../core/doc.ts'
import { PICTURE } from '../core/format.ts'
import { readProposal } from '../core/proposal.ts'
import type { Ask } from '../core/room-messages.ts'
import { may } from '../core/roles.ts'
import type { Access } from './access.ts'
import { element, inkOf, make, show } from './dom.ts'
import { describeEdit } from './history.ts'

export interface MessageOptions {
  me: string // their name, for naming what they suggest
  doc: Y.Doc
  docId: string
  branch: BranchId
  access: Access
  ask: (ask: Ask) => void
  /** Deletes this device's copy, and opens the document again as the server has it. */
  startAgain: () => Promise<void>
  go: (branch: BranchId) => void
  /** Opens the sign-in window. Null if this person is signed in. */
  signIn: () => (() => void) | null
}

export function messages({ doc, docId, branch, me, access, ask, startAgain, go, signIn }: MessageOptions): { update: () => void; preview: (change: Uint8Array) => void } {
  let shown = ''
  let looking: { id: string; size: number } | null = null

  const button = (label: string, act: () => void, look = '') => {
    const made = make('button', look, label)
    made.setAttribute('type', 'button')
    made.addEventListener('click', act)
    return made
  }
  const toBranches = () => button('Start a branch', () => element('branches-open').click())
  const linkTo = (place: BranchId) => {
    const link = document.createElement('a')
    link.className = 'button'
    link.textContent = `Go to ${branchName(access.branches, place)}`
    link.href = `#${placeOf(docId, place)}`
    link.addEventListener('click', (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return // in a tab of its own
      event.preventDefault()
      go(place)
    })
    return link
  }
  const copyText = () => {
    const made = button('Copy my text', () => {
      navigator.clipboard.writeText(textOf(doc).toString().replaceAll(PICTURE, '')).then(
        () => (made.textContent = 'Copied'),
        () => (made.textContent = 'The browser refused. Select the text and copy it.'),
      )
    })
    return made
  }

  const update = () => {
    const { state, role } = access
    const owner = access.ownerName ?? 'The owner'
    const review = state?.you.review ?? null
    const enter = signIn()
    // Written again only if something changed, as screen readers announce it and buttons would lose the focus.
    const now = JSON.stringify([role, owner, review, !enter, access.missing, access.isClosed, access.mustBranch, access.mayBranch, access.deleted, access.online, access.ownSuggestions?.id, asked()])
    if (now !== shown) {
      shown = now
      const [text, ...actions] = describe()
      element('banner').replaceChildren(...(text ? [make('p', '', text), ...actions] : []))
      show('banner', !!text)
    }
    showAsking()
    showProposals()

    function asked(): boolean {
      return !!state?.requests.some((request) => request.branch === branch && request.state === 'open')
    }

    /** For whoever may only suggest: where to make the changes, and how to send them. */
    function suggesting(): [string, ...HTMLElement[]] {
      if (branch !== MAIN && access.mayWrite) {
        if (asked()) return [`Your suggestions were sent. ${owner} or a co-owner will look at them. What you change until then is part of them.`]
        const send = access.online ? [button('Send suggestions', () => ask({ ask: 'request', message: '' }), 'main')] : []
        return [`These are your suggestions, and the shared text stays as it is. ${access.online ? 'Send them when you are ready.' : 'You can send them when you are online.'}`, ...send]
      }
      const mine = access.ownSuggestions
      if (mine) return ['You can suggest changes to this document.', linkTo(mine.id)]
      if (branch !== MAIN) return ['You can read this, but not change it. Suggestions start from main.', linkTo(MAIN)]
      if (!access.online) return ['You can suggest changes to this document once you are online.']
      return ['You can suggest changes. You work on your own copy, and the owner decides what goes in.', button('Suggest changes', () => ask({ ask: 'branch', name: freeName() }), 'main')]
    }
    function freeName(): string {
      const base = cleanBranchName(`Suggestions from ${me}`.slice(0, 36))
      const taken = new Set(access.branches.filter(({ closed }) => !closed).map(({ name }) => name.toLowerCase()))
      let name = base
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`
      return name
    }

    function describe(): [string, ...HTMLElement[]] {
      const leave = button(access.mayRead ? 'Go back to the shared version' : 'Remove this copy', () => void startAgain())
      if (role === 'gone') return ['This document was deleted by its owner. What was on this device stays here, and is not sent anywhere.', copyText()]
      if (access.deleted !== null) {
        const day = new Date(access.deleted).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })
        return [`You deleted this document, so nobody else can open it. It will be erased on ${day}. Until then you can bring it back as it was.`, button('Restore', () => ask({ ask: 'restore' }), 'main')]
      }
      if (access.missing === 'gone') return ['This document has no such branch. The link may be incomplete.', linkTo(MAIN)]
      if (access.missing) return ['Getting this branch. It has not been opened on this device before, so that needs internet.', linkTo(MAIN)]
      if (review === 'pending' && access.mustBranch) return [`You changed main, which is protected now. ${owner} has been sent those changes, and will accept or reject them. ${access.mayBranch ? 'Meanwhile you can work on a branch.' : ''}`.trim(), copyText(), ...(access.mayBranch ? [toBranches()] : [])]
      if (review === 'pending') return [`You changed this document after your access to it changed. ${owner} has been sent those changes, and will accept or reject them. Until then you can read and copy, but not type.`, copyText()]
      if (review === 'rejected') return [`${owner} did not accept the changes you made after your access changed. They are only on this device now. Copy what you want to keep.`, copyText(), leave]
      if (review === 'too-big') return ['The changes you made after your access changed are too big to send to the owner. They are only on this device. Copy what you want to keep.', copyText(), leave]
      if (review === 'accepted') return [`${owner} accepted the changes you made offline.`, button('OK', () => ask({ ask: 'seen' }))]
      const maybeSignIn = enter ? [button('Sign in', enter, 'main')] : []
      if (access.ownerKey && enter && role && role !== 'blocked') return ['This document is yours. Sign in, and you decide who can open it.', ...maybeSignIn]
      if (role === 'viewer') return [`You can read this document, but not change it. ${owner} can give you access to edit.`]
      if (role === 'waiting') return [`${owner} has to let you in. This page opens by itself when that happens.`]
      if (role === 'uninvited') return [`Only people invited by ${owner} can open this document.${enter ? ' If you were invited, sign in.' : ''}`, ...maybeSignIn]
      if (role === 'guest-refused') return [`${owner} asks everyone to sign in before opening this document.`, ...maybeSignIn]
      if (role === 'blocked') return [`${owner} has removed your access to this document. Text that was on this device already stays here.`]
      if (access.isClosed) return ['This branch is closed. You can read it, but not change it. The owner, or whoever made it, can open it again under "Branch".']
      if (access.suggests) return suggesting()
      if (access.mustBranch && !access.mayBranch) return [`Main is protected, and only ${owner} and co-owners start branches. You can work on a branch that is there already.`, button('Show the branches', () => element('branches-open').click())]
      if (access.mustBranch) return ['Main is protected. To change something, start a branch, and then ask to merge it.', toBranches()]
      return ['']
    }
  }

  /** For the owner: people who opened the link and wait to be let in. A few here; all of them are in People. */
  function showAsking(): void {
    const box = element('asking')
    const { state } = access
    const waiting = state && may(state.you.role, 'manage') ? state.people.filter(({ role }) => role === 'waiting') : []
    const now = JSON.stringify(waiting.map(({ id, name }) => [id, name]))
    if (box.dataset.shown === now) return
    box.dataset.shown = now
    const SHOWN = 3
    const choices = [['Let them edit', 'editor', 'main'], ['Let them view', 'viewer', ''], ['Refuse', 'blocked', '']] as const
    const more = make('section')
    more.append(make('p', '', `And ${waiting.length - SHOWN} more.`), button('Show everyone', () => element('people-open').click()))
    box.replaceChildren(
      ...waiting.slice(0, SHOWN).map(({ id, name, email, username, guest }) => {
        const item = make('section')
        const line = make('p')
        const who = email ?? username ?? (guest ? 'a guest, who could have typed any name' : '')
        line.append(make('strong', inkOf(name), name), ` asks to open this document${who ? ` (${who})` : ''}.`)
        item.append(line, ...choices.map(([label, role, look]) => button(label, () => ask({ ask: 'role', id, role }), look)))
        return item
      }),
      ...(waiting.length > SHOWN ? [more] : []),
    )
    show('asking', waiting.length > 0)
  }

  /** For the owner and co-owners: one line for each person whose changes wait. */
  function showProposals(): void {
    const box = element('proposals')
    const waiting = access.state?.proposals ?? []
    const now = JSON.stringify([waiting, access.branches.map(({ name }) => name), access.state?.protectedMain])
    if (box.dataset.shown === now) return
    box.dataset.shown = now
    looking = null
    box.replaceChildren(
      ...waiting.map(({ id, name, size, branch: where }) => {
        const item = make('section')
        const line = make('p')
        const why = where === MAIN && access.state?.protectedMain ? ' changed main without a branch, probably while offline.' : ' changed this document after losing the right to edit it, probably while offline.'
        line.append(make('strong', inkOf(name), name), why)
        if (where !== branch) {
          line.append(` It was on ${branchName(access.branches, where)}, so decide about it there.`)
          item.append(line, linkTo(where))
          return item
        }
        const look = button('Look at the changes', () => {
          box.querySelectorAll('.preview').forEach((preview) => preview.remove())
          item.append(make('div', 'preview', 'Loading...'))
          looking = { id, size }
          ask({ ask: 'look', id })
        })
        item.append(line, look)
        return item
      }),
    )
    show('proposals', waiting.length > 0)
  }

  function preview(change: Uint8Array): void {
    const box = element('proposals').querySelector('.preview')
    if (!box || !looking) return
    const { id, size } = looking
    const { edits, unexplained } = readProposal(doc, change)
    const list = make('ul')
    list.append(...edits.map((edit) => describeEdit(edit)))
    const answer = (decision: 'accept' | 'reject') => () => ask({ ask: decision, id, size })
    box.replaceChildren(list, button('Accept', answer('accept'), 'main'), button('Reject', answer('reject')))
    if (unexplained) box.prepend(make('p', '', 'This changes text without saying what it changed, which this app never does. Reject it unless you expected it.'))
  }
  return { update, preview }
}
