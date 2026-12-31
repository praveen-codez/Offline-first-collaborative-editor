// One Durable Object per document. It stores changes, forwards them to those who may read them on the same branch,
// and decides who may do what. It copies text between branches when asked, and knows nothing about clashes.
import { DurableObject } from 'cloudflare:workers'
import * as Y from 'yjs'
import { MAIN, MAIN_NAME, type BranchId } from '../core/branches.ts'
import { textOf } from '../core/doc.ts'
import { cleanLabel } from '../core/links.ts'
import { LARGEST_PAGE, pageOf, versionOf, withReport } from '../core/publish.ts'
import { isTitleOf, titleOf } from '../core/title.ts'
import { addsAnything, holdsPick } from '../core/changes.ts'
import { packPresence, readPresence } from '../core/presence.ts'
import { MessageType, pack, unpack } from '../core/protocol.ts'
import { packJson, readAsk, type Ask, type Deed, type FromServer, type InviteAnswer, type PublishAnswer, type RoomState } from '../core/room-messages.ts'
import { handlesOf, may, type User } from '../core/roles.ts'
import { DocumentAccess } from './access/access.ts'
import type { IndexEntry } from './auth/accounts.ts'
import { identity } from './auth/identity.ts'
import { BranchList, type Branch } from './branches.ts'
import { RequestList } from './requests.ts'
import { KEEP } from './access/lifetime.ts'
import { KeyValues } from './sql.ts'
import { createTextTables, StoredText } from './text.ts'
import type { Env } from './worker.ts'

/** How the Worker tells a room who is connecting. A browser cannot set it: the Worker always replaces it. */
export const VISITOR = 'x-visitor'
export interface Visitor {
  docId: string
  branch: BranchId
  user: User | null // null: a connection that did not say who it is
  session: string | null // the sign-in it belongs to, so that signing out can close it
  link?: string // the code of the share link it came by
}
/** Kept with each connection, as the room's memory is lost whenever it sleeps. */
interface Connection extends Visitor {
  id: number // tells connections apart
  over?: true // told to close. A changed page could go on sending, so nothing it says counts any more.
}

const MAX_PRESENCE = 32_000 // bytes
const MAX_FRAME = 16_000_000 // bytes; several pictures added offline arrive as one message
const MAX_PROPOSAL = 1_900_000 // bytes; one row

export class Room extends DurableObject<Env> {
  /** The text of main, and of every branch that somebody has open. */
  private readonly texts = new Map<BranchId, StoredText>()
  // Not readonly: erasing a document reads them from storage again.
  private branches!: BranchList
  private requests!: RequestList
  private access!: DocumentAccess
  /** Sessions that ended a moment ago: one of their connections may still be on its way. */
  private readonly ended = new Set<string>()

  // Memory is lost whenever the room sleeps, so everything is rebuilt from SQLite each time it wakes.
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.load()
  }
  private load(): void {
    const { sql } = this.ctx.storage
    createTextTables(sql)
    this.access = new DocumentAccess(sql)
    this.branches = new BranchList(sql)
    this.requests = new RequestList(sql)
    this.texts.clear()
  }

  /** A branch's text, read from storage the first time it is needed. */
  private textOf(branch: BranchId): StoredText {
    let text = this.texts.get(branch)
    if (!text) this.texts.set(branch, (text = new StoredText(this.ctx.storage, branch)))
    return text
  }
  /** Memory is limited, so a branch nobody has open is not kept in it. */
  private forgetUnused(leaving?: WebSocket): void {
    const open = new Set(this.sockets.filter((socket) => socket !== leaving).map((socket) => connectionOf(socket).branch))
    for (const branch of this.texts.keys()) if (branch !== MAIN && !open.has(branch)) this.texts.delete(branch)
  }

  override async fetch(request: Request): Promise<Response> {
    const visitor = JSON.parse(decodeURIComponent(request.headers.get(VISITOR)!)) as Visitor
    await this.access.rules.roomKey() // made once, before anyone needs it
    if (visitor.session && this.ended.has(visitor.session)) return new Response('Signed out', { status: 401 })
    const { 0: client, 1: server } = new WebSocketPair()
    this.ctx.acceptWebSocket(server) // lets the room sleep while people stay connected
    server.serializeAttachment({ ...visitor, id: crypto.getRandomValues(new Uint32Array(1))[0]! } satisfies Connection)
    let joined = false
    if (visitor.user && !this.access.lifetime.erased) {
      joined = !!visitor.link && this.access.join(visitor.user, visitor.link, Date.now())
      this.access.arrive(visitor.user)
      const { id, was } = visitor.user
      if (was) for (const list of [this.branches, this.requests]) list.changeMaker(was, id)
    }
    if (joined) this.tellEveryone()
    else this.tellOthers(server)
    this.report(visitor.docId)
    return new Response(null, { status: 101, webSocket: client })
  }

  /** Closes what a session has open here. Its pages connect again, as whoever they are by then. */
  endSession(session: string): void {
    this.ended.add(session)
    for (const socket of this.sockets) if (connectionOf(socket).session === session) this.end(socket, 'signed out')
  }
  private end(socket: WebSocket, why: string): void {
    socket.serializeAttachment({ ...connectionOf(socket), over: true } satisfies Connection)
    socket.close(4001, why)
  }
  private get sockets(): WebSocket[] {
    return this.ctx.getWebSockets().filter((socket) => !connectionOf(socket).over)
  }

  override async webSocketMessage(socket: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (connectionOf(socket).over) return
    if (typeof raw === 'string' || raw.byteLength < 5 || raw.byteLength > MAX_FRAME) {
      socket.close(1009, 'bad message')
      return
    }
    const { type, id, data } = unpack(raw)
    if (type === MessageType.hello) this.greet(socket, data)
    else if (!this.branches.has(connectionOf(socket).branch)) return // it has been told
    else if (type === MessageType.missing || type === MessageType.change) this.receive(socket, type, id, data)
    else if (type === MessageType.presence && data.length && data.length <= MAX_PRESENCE) this.showPresence(socket, data)
    else if (type === MessageType.control) {
      const ask = readAsk(data)
      if (ask) {
        await this.answer(socket, ask)
        this.report(connectionOf(socket).docId)
      }
    }
  }

  override webSocketClose(socket: WebSocket, code: number): void {
    try {
      socket.close(code === 1005 || code === 1006 ? 1000 : code) // those two codes may not be sent
    } catch {
      // already closed
    }
    const { branch, id, docId } = connectionOf(socket)
    this.report(docId) // the title may have changed
    this.sendToReaders(branch, socket, pack(MessageType.presence, id)) // no data: they have gone
    this.tellOthers(socket, socket)
    this.forgetUnused(socket)
  }

  /* People and rules */

  private roleOf(socket: WebSocket) {
    return this.access.roleOf(connectionOf(socket).user)
  }

  /** What one person may know about the document's people and rules. */
  private stateFor(socket: WebSocket, leaving?: WebSocket): RoomState {
    const { user, branch } = connectionOf(socket)
    const role = this.access.roleOf(user)
    const { access, guests, roomSig, keyRetired, protectedMain, ownersBranch } = this.access.rules.settings
    const boss = this.access.owner()
    const others = may(role, 'read') ? this.sockets.filter((other) => other !== leaving) : []
    const here = others.filter((other) => connectionOf(other).branch === branch)
    return {
      inks: Object.fromEntries(others.flatMap((other) => {
        const ink = connectionOf(other).user?.ink
        return ink === undefined ? [] : [[this.nameOf(other), ink]]
      })),
      you: { id: user?.id ?? null, role, review: user ? this.access.refused.reviewOf(user.id, branch) : null },
      // Guests learn the owner's name only.
      owner: boss ? { name: boss.name, ...(user && !user.guest ? { email: boss.email, username: boss.username } : { email: null, username: null }) } : null,
      access,
      guests,
      here: here.map((other) => ({ connection: connectionOf(other).id, name: this.nameOf(other), role: this.roleOf(other) })),
      elsewhere: others.flatMap((other) => (here.includes(other) || !may(this.roleOf(other), 'read') ? [] : { branch: connectionOf(other).branch, name: this.nameOf(other) })),
      branches: may(role, 'read') ? [...this.branches.all.values()].map((one) => ({ id: one.id, name: one.name, parent: one.parent, by: one.by, closed: one.closed, mayClose: this.mayClose(one, user) })) : [],
      requests: may(role, 'read') ? this.requests.listFor(user) : [],
      protectedMain,
      ownersBranch,
      noBranch: may(role, 'read') && !this.branches.has(branch),
      people: may(role, 'settle') ? this.access.list() : [],
      links: may(role, 'manage') ? this.access.links.list() : [],
      published: may(role, 'manage') && this.published?.version ? { name: this.published.name, version: this.published.version } : null,
      proposals: may(role, 'settle') ? this.access.waiting() : [],
      roomKey: this.access.rules.roomPub,
      signed: !!roomSig,
      keyRetired,
      deleted: may(role, 'manage') && this.access.lifetime.deleted !== null ? this.access.lifetime.deleted + this.waitBeforeErasing : null,
    }
  }
  /** The name of the public page, which stays, and the version on it. No version: it is not published now. */
  private get published(): { name: string; version: string | null } | null {
    return new KeyValues(this.ctx.storage.sql, 'published').read('page')
  }
  private async takeDown(): Promise<boolean> {
    const page = this.published
    if (!page?.version) return false
    await this.env.PAGE.getByName(page.name).remove()
    new KeyValues(this.ctx.storage.sql, 'published').write('page', { name: page.name, version: null })
    return true
  }

  private nameOf(socket: WebSocket): string {
    const { user } = connectionOf(socket)
    return (user && this.access.members.get(user.id)?.name) ?? user?.name ?? ''
  }
  /** Whoever made a branch may close it, and so may the owner and co-owners. The same people may open it again. */
  private mayClose({ maker }: Branch, user: User | null): boolean {
    const role = this.access.roleOf(user)
    return may(role, 'settle') || (may(role, 'suggest') && user?.id === maker)
  }

  private tell(socket: WebSocket, leaving?: WebSocket): void {
    send(socket, pack(MessageType.control, 0, packJson({ state: this.stateFor(socket, leaving) })))
  }
  private tellOthers(socket: WebSocket, except?: WebSocket): void {
    for (const other of this.sockets) if (other !== socket) this.tell(other, except)
  }
  private tellEveryone(): void {
    const sockets = this.sockets
    this.access.trustWriters(sockets.flatMap((socket) => connectionOf(socket).user ?? []))
    for (const socket of sockets) this.tell(socket)
  }

  /** Something a page asks for. Every rule about who may ask for what is here, whatever the page showed. */
  private async answer(socket: WebSocket, ask: Ask): Promise<void> {
    const { user, docId, branch } = connectionOf(socket)
    if (!user) return
    const { access } = this
    const role = access.roleOf(user)
    if (access.lifetime.deleted !== null && ask.ask !== 'restore' && ask.ask !== 'activity') return // nothing else happens in a deleted document
    const { settings } = access.rules
    const nameOf = (id: string) => access.members.get(id)?.name ?? 'Someone'
    const log = (deed: Deed) => access.activity.add(this.nameOf(socket), deed, Date.now())
    switch (ask.ask) {
      case 'delete': {
        if (!may(role, 'manage') || !isTitleOf(ask.title, textOf(this.textOf(MAIN).doc).toString())) return
        const now = Date.now()
        await this.takeDown() // bringing the document back does not publish it again
        access.lifetime.delete(now)
        await this.ctx.storage.setAlarm(now + this.waitBeforeErasing)
        log({ did: 'delete' })
        break
      }
      case 'restore':
        if (!may(role, 'manage') || access.lifetime.deleted === null) return
        access.lifetime.restore()
        await this.ctx.storage.deleteAlarm()
        log({ did: 'restore' })
        break
      case 'claim':
        if (!(await access.claim(user, docId, ask))) return
        if (role !== 'owner') log({ did: 'claim' }) // pages prove it again each time they connect
        break
      case 'key': {
        const grant = may(role, 'settle') ? await access.rules.grant(docId, ask.pub, user.id) : null
        if (grant) send(socket, pack(MessageType.control, 0, packJson({ grant } satisfies FromServer)))
        return
      }
      case 'role': {
        const before = access.members.get(ask.id)
        if (!may(role, 'manage') || !before) return
        access.give(ask.id, ask.role)
        if (before.role !== (access.members.get(ask.id)?.role ?? null)) log({ did: 'role', who: before.name, role: ask.role })
        break
      }
      case 'transfer':
        if (!may(role, 'manage') || !access.transfer(ask.id)) return
        log({ did: 'transfer', who: nameOf(ask.id) })
        break
      case 'invite': {
        if (!may(role, 'manage')) return
        const who = ask.email
        const answer = (outcome: InviteAnswer['outcome']) => this.reply(socket, { invite: { who, outcome } })
        // Tied to the account from now on, as its username could later belong to somebody else.
        const found = await identity(this.env).accountFor(user.id, who)
        if (found === 'many') return answer('many')
        const { account } = found
        // An invitation waiting for a username nobody has would go to whoever took it first.
        if (!account && !who.includes('@')) return answer('unknown')
        const shown = access.members.list().filter((member) => handlesOf(member).includes(who))
        const { owners } = access.rules.settings
        if ((account && owners.includes(account)) || shown.some((member) => owners.includes(member.id))) return answer('owner')
        // A Google address without an account waits: they may sign in with it later.
        const added = account ? access.members.inviteAccount(account, who, ask.role) : access.members.invite(who, ask.role)
        if (!added) return answer('full')
        log({ did: 'invite', who, role: ask.role })
        // Only what the list showed already, so that an address tells nothing about who has an account.
        answer(shown.length ? 'changed' : 'added')
        break
      }
      case 'publish': {
        if (!may(role, 'manage') || !settings.owned || branch !== MAIN) return
        const answer = (outcome: PublishAnswer) => this.reply(socket, { publish: outcome })
        const page = pageOf(textOf(this.textOf(MAIN).doc))
        const version = await versionOf(page)
        if (version !== ask.version) return answer('stale')
        const before = this.published
        const name = before?.name ?? [...crypto.getRandomValues(new Uint8Array(8))].map((byte) => byte.toString(16).padStart(2, '0')).join('')
        const html = withReport(page, name)
        if (new TextEncoder().encode(html).length > LARGEST_PAGE) return answer('too-big')
        if (!(await this.env.PAGE.getByName(name).put(html))) return answer('blocked')
        new KeyValues(this.ctx.storage.sql, 'published').write('page', { name, version })
        log({ did: 'publish', again: !!before?.version })
        answer('done')
        break
      }
      case 'unpublish':
        if (!may(role, 'manage') || !(await this.takeDown())) return
        log({ did: 'unpublish' })
        break
      case 'link-make': {
        if (!may(role, 'manage') || !settings.owned) return
        if (!access.links.make(ask.label, ask.access, ask.guests, ask.days, Date.now())) return this.reply(socket, { linkFull: true })
        log({ did: 'link', label: cleanLabel(ask.label), access: ask.access })
        break
      }
      case 'link-off': {
        const link = access.links.list().find(({ code }) => code === ask.code)
        if (!may(role, 'manage') || !link) return
        access.turnOff(ask.code, ask.remove)
        log({ did: 'link-off', label: link.label, removed: ask.remove })
        break
      }
      case 'access':
        if (!may(role, 'manage') || settings.access === ask.access) return
        access.rules.change({ access: ask.access })
        log({ did: 'access', access: ask.access })
        break
      case 'guests':
        if (!may(role, 'manage') || settings.guests === ask.on) return
        access.rules.change({ guests: ask.on })
        log({ did: 'guests', on: ask.on })
        break
      case 'activity':
        if (may(role, 'settle')) this.reply(socket, { activity: access.activity.list() })
        return
      case 'look': {
        const data = may(role, 'settle') ? access.refused.dataOf(ask.id, branch) : null
        if (data) send(socket, pack(MessageType.proposal, 0, data))
        return
      }
      case 'accept':
      case 'reject': {
        const data = may(role, 'settle') ? access.refused.dataOf(ask.id, branch) : null
        if (!data) return
        if (data.length !== ask.size) break // more has arrived since they looked, so show them that first
        if (ask.ask === 'accept' && !this.keep(socket, branch, data)) return
        access.refused.set(ask.id, branch, ask.ask === 'accept' ? 'accepted' : 'rejected')
        log({ did: ask.ask, who: nameOf(ask.id), branch: branch === MAIN ? MAIN_NAME : (this.branches.all.get(branch)?.name ?? branch) })
        if (ask.ask === 'accept') this.sendToReaders(branch, null, pack(MessageType.change, 0, data))
        break
      }
      case 'seen':
        if (access.refused.reviewOf(user.id, branch) === 'pending') return // the owner has yet to decide
        access.refused.set(user.id, branch, null)
        break
      case 'branch': {
        if (may(role, 'write')) {
          if (access.rules.settings.ownersBranch && !may(role, 'settle')) return // also where they may not type, such as on a protected main
        } else {
          // Whoever only suggests gets one branch at a time, off main, also when only owners start branches.
          if (!may(role, 'suggest') || branch !== MAIN) return
          const theirs = [...this.branches.all.values()].find((one) => one.maker === user.id && one.parent === MAIN && !one.closed)
          if (theirs) return this.reply(socket, { branched: theirs.id })
        }
        const made = this.branches.add(ask.name, branch, user, this.nameOf(socket))
        if (typeof made === 'string') return this.reply(socket, { refused: made })
        // Copied here and not by the page: an editor may not send the picks of a co-owner, which the text can hold.
        if (!this.keep(socket, made.id, Y.encodeStateAsUpdate(this.textOf(branch).doc))) {
          this.branches.remove(made)
          return
        }
        this.tellEveryone()
        this.forgetUnused()
        return this.reply(socket, { branched: made.id })
      }
      case 'update': {
        const parent = this.branches.all.get(branch)?.parent
        if (parent === undefined || !this.mayEdit(user, branch)) return
        const data = Y.encodeStateAsUpdate(this.textOf(parent).doc, Y.encodeStateVector(this.textOf(branch).doc))
        const updated = addsAnything(this.textOf(branch).doc, Y.decodeUpdate(data))
        if (updated) {
          if (!this.keep(socket, branch, data)) return
          this.sendToReaders(branch, null, pack(MessageType.change, 0, data))
        }
        this.forgetUnused()
        return this.reply(socket, { updated })
      }
      case 'fetch':
        // Whoever may read can open any branch.
        if (!may(role, 'read') || !this.branches.has(ask.id)) return
        this.reply(socket, { text: ask.id })
        send(socket, pack(MessageType.branch, 0, Y.encodeStateAsUpdate(this.textOf(ask.id).doc)))
        this.forgetUnused()
        return
      case 'close': {
        const chosen = this.branches.all.get(ask.id)
        if (!chosen || chosen.closed === ask.closed || !this.mayClose(chosen, user)) return
        const problem = ask.closed ? null : this.branches.problem(chosen.name)
        if (problem) return this.reply(socket, { refused: problem })
        this.branches.setClosed(chosen, ask.closed)
        const open = this.requests.openFor(ask.id)
        if (open) this.requests.decide(open, 'withdrawn', this.nameOf(socket)) // nobody could merge it now
        break
      }
      case 'rename': {
        const chosen = this.branches.all.get(ask.id)
        if (!chosen || !this.mayClose(chosen, user)) return
        const problem = this.branches.rename(chosen, ask.name)
        if (problem) return this.reply(socket, { refused: problem })
        break
      }
      case 'owners-branch':
        if (!may(role, 'manage') || settings.ownersBranch === ask.on) return
        access.rules.change({ ownersBranch: ask.on })
        log({ did: 'owners-branch', on: ask.on })
        break
      case 'protect':
        if (!may(role, 'manage') || settings.protectedMain === ask.on) return
        access.rules.change({ protectedMain: ask.on })
        log({ did: 'protect', on: ask.on })
        break
      case 'request': {
        const about = this.branches.all.get(branch)
        if (!about || about.closed || !this.mayEdit(user, branch) || this.requests.openFor(branch)) return
        this.requests.add(branch, ask.message, user, this.nameOf(socket))
        break
      }
      case 'withdraw':
      case 'decline': {
        const request = this.requests.all.get(ask.n)
        if (request?.state !== 'open' || !(ask.ask === 'withdraw' ? request.maker === user.id : may(role, 'settle'))) return
        this.requests.decide(request, ask.ask === 'withdraw' ? 'withdrawn' : 'declined', this.nameOf(socket), ask.ask === 'decline' ? ask.reason : '')
        break
      }
      case 'merged': {
        const merged = this.branches.all.get(ask.id)
        if (!merged || !may(role, 'write')) return
        // Somebody may have typed on it since it was fetched. Closed now, that text would be out of sight.
        const all = Y.decodeUpdate(Y.encodeStateAsUpdate(this.textOf(ask.id).doc))
        const isSo = !addsAnything(this.textOf(merged.parent).doc, all)
        this.forgetUnused()
        if (!isSo) return this.reply(socket, { unmerged: ask.id })
        const open = this.requests.openFor(ask.id)
        if (open) this.requests.decide(open, 'merged', this.nameOf(socket))
        if (ask.close && this.mayClose(merged, user)) this.branches.setClosed(merged, true)
        break
      }
    }
    this.tellEveryone()
  }

  private reply(socket: WebSocket, answer: FromServer): void {
    send(socket, pack(MessageType.control, 0, packJson(answer)))
  }

  private mayEdit(user: User | null, branch: BranchId): boolean {
    if (this.access.lifetime.deleted !== null || this.access.lifetime.erased) return false
    const role = this.access.roleOf(user)
    if (branch === MAIN && this.access.rules.settings.protectedMain && !may(role, 'settle')) return false
    // While the owner has yet to decide about someone's changes, or has rejected them, their copy still holds them.
    const review = user && this.access.refused.reviewOf(user.id, branch)
    const theirs = may(role, 'suggest') && !!user && this.branches.all.get(branch)?.maker === user.id
    return (may(role, 'write') || theirs) && (!review || review === 'accepted')
  }

  /** How long a deleted document waits for its owner. */
  private get waitBeforeErasing(): number {
    return Number(this.env.ERASE_AFTER) || KEEP
  }

  /** The day a deleted document is erased. Copies on people's devices are out of reach. */
  override async alarm(): Promise<void> {
    const { lifetime } = this.access
    if (lifetime.deleted === null || lifetime.erased) return
    const due = lifetime.deleted + this.waitBeforeErasing
    if (Date.now() < due) return this.ctx.storage.setAlarm(due)
    await this.erase()
  }
  private async erase(): Promise<void> {
    const { lifetime } = this.access
    await this.takeDown() // before its name is forgotten with everything else
    await this.ctx.storage.deleteAll()
    lifetime.markErased()
    this.load() // what is in memory still points at the old tables. Now it finds only the mark
    this.tellEveryone()
  }

  /** An owner deleted their account. With another owner left, the document stays theirs. */
  async eraseFor(person: string): Promise<void> {
    const { rules, lifetime } = this.access
    const { owners } = rules.settings
    if (lifetime.erased || !owners.includes(person)) return
    if (owners.length === 1) return this.erase()
    rules.change({ owners: owners.filter((owner) => owner !== person) })
    this.tellEveryone()
  }

  /** Tells the accounts who owns this document and who was invited, when that or its title changed. */
  private report(docId: string): void {
    const { lifetime, rules, members } = this.access
    if (lifetime.erased) return
    const owners = rules.settings.owned ? rules.settings.owners : []
    const people: IndexEntry[] = owners.map((who) => ({ who, owns: true, role: null }))
    // A deleted document is nobody's to open, but still its owner's.
    for (const member of lifetime.deleted === null ? members.list() : []) {
      const { id, role, guest, email } = member
      if (!role || role === 'blocked' || guest || owners.includes(id)) continue
      // An invitation is for an account, or for an address that has none yet.
      const who = !members.isInvitation(member) ? id : id.startsWith('invite:id:') ? id.slice('invite:id:'.length) : email
      if (who) people.push({ who, owns: false, role })
    }
    if (!people.length && !this.indexed.read('sent')) return // nothing to say, and nothing said before
    const sent = [titleOf(textOf(this.textOf(MAIN).doc).toString()), this.access.owner()?.name ?? '', people] as const
    if (JSON.stringify(sent) === JSON.stringify(this.indexed.read('sent'))) return
    this.ctx.waitUntil(
      identity(this.env)
        .indexDocument(docId, ...sent)
        .then(() => void this.indexed.write('sent', sent))
        .catch((error: unknown) => console.error('The list of documents could not be updated', error)),
    )
  }
  private get indexed(): KeyValues {
    return new KeyValues(this.ctx.storage.sql, 'indexed')
  }

  /** Where someone is and what they are typing. Never stored. */
  private showPresence(socket: WebSocket, data: Uint8Array): void {
    const { user, branch, id } = connectionOf(socket)
    if (!may(this.access.roleOf(user), 'read')) return
    let shown: Uint8Array | null = data
    if (!this.mayEdit(user, branch)) {
      const presence = readPresence(data) // someone who may not edit must not draw letters into others' text either
      shown = presence && packPresence({ ...presence, added: [], removed: [] })
    }
    if (shown) this.sendToReaders(branch, socket, pack(MessageType.presence, id, shown))
  }

  /** To everyone who has this branch open and may read. */
  private sendToReaders(branch: BranchId, except: WebSocket | null, frame: Uint8Array): void {
    for (const other of this.sockets) {
      if (other !== except && connectionOf(other).branch === branch && may(this.roleOf(other), 'read')) send(other, frame)
    }
  }

  /* The document */

  /** Overridden in tests to imitate a full or failing store. */
  protected store(text: StoredText, data: Uint8Array): void {
    text.store(data)
  }

  private greet(socket: WebSocket, theirState: Uint8Array): void {
    const { user, branch } = connectionOf(socket)
    if (!this.branches.has(branch)) return this.tell(socket)
    const { doc } = this.textOf(branch)
    let missing: Uint8Array
    try {
      missing = Y.encodeStateAsUpdate(doc, theirState)
    } catch {
      socket.close(1007, 'bad hello')
      return
    }
    this.tell(socket)
    const mayRead = may(this.access.roleOf(user), 'read')
    if (mayRead) socket.send(pack(MessageType.missing, 0, missing))
    // Someone who lost access gets no text, but is still asked for what they typed before they knew.
    if (mayRead || (user && this.access.members.get(user.id)?.trusted)) socket.send(pack(MessageType.hello, 0, Y.encodeStateVector(doc)))
  }

  private receive(socket: WebSocket, type: number, id: number, data: Uint8Array): void {
    let change: ReturnType<typeof Y.decodeUpdate>
    try {
      change = Y.decodeUpdate(data) // applying a damaged update could leave half of it in memory
    } catch {
      socket.close(1007, 'bad change')
      return
    }
    const { user, branch } = connectionOf(socket)
    const allowed = this.mayEdit(user, branch) && (may(this.access.roleOf(user), 'settle') || !holdsPick(change, this.access.rules.settings.keyRetired))
    if ((type === MessageType.missing || !allowed) && !addsAnything(this.textOf(branch).doc, change)) {
      send(socket, pack(MessageType.saved, id)) // most reconnections, so do not use up a row
      return
    }
    if (!allowed) {
      send(socket, pack(MessageType.refused, id))
      if (user) this.propose(user, branch, data)
      return
    }
    if (!this.keep(socket, branch, data)) return
    socket.send(pack(MessageType.saved, id)) // Durable Objects hold this back until the write is on disk
    this.sendToReaders(branch, socket, pack(MessageType.change, 0, data))
  }

  /** Stores a change and adds it to a branch. False if it could not be stored. */
  private keep(socket: WebSocket, branch: BranchId, data: Uint8Array): boolean {
    const text = this.textOf(branch)
    // Store before applying. Otherwise, after a failed write, the next handshake would claim to have
    // text that is not stored, and the browser would never send it again.
    try {
      this.store(text, data)
    } catch (error) {
      console.error('Could not store a change', error)
      socket.close(1011, 'not saved')
      return false
    }
    text.apply(data)
    return true
  }

  /** Keeps changes from someone who could edit before, for the owner to accept or reject. */
  private propose({ id }: User, branch: BranchId, data: Uint8Array): void {
    const { refused, members, lifetime } = this.access
    if (lifetime.deleted !== null || lifetime.erased) return // nobody can change it, so there is nothing to decide
    const review = refused.reviewOf(id, branch)
    if (!members.get(id)?.trusted || review === 'rejected' || review === 'too-big') return
    const before = refused.dataOf(id, branch)
    const all = before ? Y.mergeUpdates([before, data]) : data
    if (before && all.length === before.length) return // sent again after reconnecting
    if (all.length > MAX_PROPOSAL) refused.set(id, branch, 'too-big')
    else refused.set(id, branch, 'pending', all)
    this.tellEveryone()
  }
}

const connectionOf = (socket: WebSocket): Connection => ({ branch: MAIN, ...(socket.deserializeAttachment() as Partial<Connection>) }) as Connection // one from before branches has none

function send(socket: WebSocket, frame: Uint8Array): void {
  try {
    socket.send(frame)
  } catch {
    // it is closing; it will catch up when it reconnects
  }
}
