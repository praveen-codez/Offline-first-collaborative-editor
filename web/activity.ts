// The activity log in the People window: who changed what about access, newest first. The room writes it; names in
// it come from other people, so they go in as plain text.
import type { Deed, Happening } from '../core/room-messages.ts'
import type { GivenRole, LinkAccess } from '../core/roles.ts'
import { make } from './dom.ts'

const RULES: Record<LinkAccess, string> = {
  edit: 'anyone with the link can edit',
  view: 'anyone with the link can view',
  ask: 'anyone with the link can ask',
  invited: 'only the people chosen can open it',
}
const MAY: Record<GivenRole, string> = { coowner: 'be a co-owner', editor: 'edit', suggester: 'suggest changes', viewer: 'view', blocked: 'have no access' }

/** One line of the log in words. */
export function sentenceOf(by: string, deed: Deed): string {
  switch (deed.did) {
    case 'claim': return `${by} became the owner.`
    case 'role':
      if (deed.role === null) return `${by} gave ${deed.who} the same access as everyone else.`
      if (deed.role === 'blocked') return `${by} removed the access of ${deed.who}.`
      return deed.role === 'coowner' ? `${by} made ${deed.who} a co-owner.` : `${by} let ${deed.who} ${MAY[deed.role]}.`
    case 'invite': return `${by} invited ${deed.who} to ${MAY[deed.role]}.`
    case 'joined': return `${deed.who} opened it for the first time, after being invited.`
    case 'access': return `${by} changed who else can open it: ${RULES[deed.access]}.`
    case 'guests': return deed.on ? `${by} let guests in without signing in.` : `${by} asked guests to sign in.`
    case 'protect': return deed.on ? `${by} protected main.` : `${by} stopped protecting main.`
    case 'owners-branch': return deed.on ? `${by} let only owners and co-owners start branches.` : `${by} let everyone who can edit start branches.`
    case 'accept': return `${by} accepted the offline changes of ${deed.who} on ${deed.branch}.`
    case 'reject': return `${by} rejected the offline changes of ${deed.who} on ${deed.branch}.`
    case 'transfer': return `${by} made ${deed.who} the owner.`
    case 'delete': return `${by} deleted the document.`
    case 'restore': return `${by} restored the document.`
    case 'publish': return deed.again ? `${by} updated the public page.` : `${by} published the document to the web.`
    case 'unpublish': return `${by} took the public page down.`
    case 'link': return `${by} made a share link${deed.label && ` "${deed.label}"`} to ${deed.access}.`
    case 'link-off': return `${by} turned off the share link${deed.label && ` "${deed.label}"`}${deed.removed ? ' and removed the access it gave' : ''}.`
    case 'joined-link': return `${deed.who} opened it with the share link${deed.label && ` "${deed.label}"`}.`
  }
}

/** The log as rows. The time is the room's clock when it happened, only for reading. */
export function activityRows(log: readonly Happening[]): HTMLElement[] {
  return log.map(({ at, by, deed }) => {
    const row = make('li')
    const time = make('time', '', new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))
    time.setAttribute('datetime', new Date(at).toISOString())
    row.append(make('span', '', sentenceOf(by, deed)), time)
    return row
  })
}
