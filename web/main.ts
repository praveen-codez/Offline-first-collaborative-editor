// Start-up. The order matters: a wrong order loses notes or creates false clashes.
import type * as Y from 'yjs'
import { MAIN, placeOf, readPlace } from '../core/branches.ts'
import type { Clash } from '../core/clashes.ts'
import { createDoc, metaOf, notesOf, textOf } from '../core/doc.ts'
import { announceOwner, ownerName } from '../core/owner.ts'
import { OwnerPolicy } from '../core/policy.ts'
import { NOTE, Recorder } from '../core/recorder.ts'
import type { Ask } from '../core/room-messages.ts'
import { may } from '../core/roles.ts'
import { titleOf, withVersions, wordsAfterTitle } from '../core/title.ts'
import { Access } from './access.ts'
import { watchAway } from './away.ts'
import { notificationBell } from './bell.ts'
import { accountWindow } from './auth/account.ts'
import { Refused, Session } from './auth/session.ts'
import { signInWindow } from './auth/sign-in.ts'
import { BranchTexts } from './branch-text.ts'
import { branchesPanel } from './branches.ts'
import { goToClash, setClashes, setOpinions, setPicker, type Opinions, type OnPick } from './clash-box.ts'
import { watchClashes } from './clashes.ts'
import { commitsPanel } from './commits.ts'
import { element, initialOf, inkOf, make, setText, show, useInks } from './dom.ts'
import { createEditor, setEditable } from './editor.ts'
import { showHistory } from './history.ts'
import { offlineBadge } from './badge.ts'
import { liftPage } from './motion.ts'
import { closeHome, openHome, signName } from './home.ts'
import { watchInstall } from './install.ts'
import { forgetLinkCode, linkCodeFor, takeLinkCode } from './link-code.ts'
import { editorMenus, placeUnder } from './menus.ts'
import { mergeWindow } from './merge.ts'
import { messages } from './messages.ts'
import { takeOpened } from './open-file.ts'
import { backUp, createDocument, restore } from './owner.ts'
import { watchNews } from './news.ts'
import { overview } from './overview.ts'
import { handover } from './handover.ts'
import { contributionsWindow } from './contributions.ts'
import { prefer, supportersOf } from '../core/opinions.ts'
import { peoplePanel } from './people.ts'
import { publishWindow } from './publish.ts'
import { PresenceClient } from './presence.ts'
import { RecentDocuments } from './recent.ts'
import { editText, forgetUndo } from './rich.ts'
import { requestsPanel } from './requests.ts'
import { replayWindow } from './replay.ts'
import { reviewPanel } from './review.ts'
import { savedPanel, showReady } from './saved.ts'
import { claimDocument, keepOnDevice, localStore, ownerKeys, type KeptOwner } from './store.ts'
import { SyncClient, type SyncStatus } from './sync.ts'
import { themePickers } from './theme.ts'
import { tourWindow } from './tour.ts'
import { arrive } from './travel.ts'
import { keepAppUpToDate } from './update.ts'
import { whoWindow } from './who.ts'
import { writingCheck, type WritingCheck } from './writing.ts'

const NAME = 'name'
const SITE = document.title
const session = new Session()
const recent = new RecentDocuments(localStore)
themePickers()
tourWindow()
watchInstall()
takeLinkCode() // first, so that nothing else reads the address with it

function notice(text: string): void {
  setText('notice-text', text)
  for (const picture of document.querySelectorAll('.gliding-page, .trip')) picture.remove() // no document follows it
  show('notice')
}

/** The document, and maybe a branch, is in the link after "#". */
const linkedPlace = () => readPlace(location.hash.slice(1))
const place = () => {
  const linked = linkedPlace()
  return linked && placeOf(linked.docId, linked.branch)
}
/** Everything starts again as this person: a linked document then opens by itself. */
function startAs(name: string): void {
  localStore.setItem(NAME, name)
  location.reload()
}
const openSignIn = signInWindow({ session, place, onEntered: () => startAs(session.account.user!.name) })
const openAccount = accountWindow({
  session,
  place,
  onRenamed: startAs,
})

const bell = notificationBell({ session, check: () => void warnAccount(), openAccount: () => openAccount() })
let closedLeaving = false // the box is asked about again and again, and must stay closed

/** Tells a signed-in person about another sign-in, or that their account is about to be deleted. */
async function warnAccount(): Promise<void> {
  if (!session.signedIn) return
  const alerts = await session.alerts().catch(() => null) // offline: next time
  if (!alerts) return
  bell.show(alerts)
  const { signIn, leaving } = alerts // what was shared with them is in the bell
  const bar = element('account-alert')
  const act = element('alert-act')
  const dismiss = element('alert-dismiss')
  const day = (time: number) => new Date(time).toLocaleDateString(undefined, { dateStyle: 'medium' })
  bar.hidden = leaving === null ? !signIn : closedLeaving
  if (leaving !== null) {
    bar.querySelector('p')!.textContent = `Your account will be deleted on ${day(leaving)}.`
    setText('alert-act', 'Keep my account')
    setText('alert-dismiss', 'Close')
  } else if (signIn) {
    bar.querySelector('p')!.textContent = `${signIn.device} signed in to your account on ${day(signIn.at)}. Was that you?`
    setText('alert-act', 'No, sign it out')
    setText('alert-dismiss', 'Yes, it was me')
  }
  const done = (request: Promise<unknown>) =>
    request.then(warnAccount, () => (bar.querySelector('p')!.textContent = 'The server could not be reached. Try again.'))
  act.onclick = () => {
    if (leaving !== null) return void done(session.keepAccount())
    // Then the password, which whoever that was may know.
    void done(session.endSession(signIn!.id)).then(() => openAccount('Signed out. Now change your password, under Password.'))
  }
  dismiss.onclick = () => {
    if (leaving !== null) bar.hidden = closedLeaving = true
    else void done(session.sawSignIns())
  }
}
void warnAccount()

async function start(author: string): Promise<void> {
  const landTrip = arrive()
  const landPage = landTrip ?? liftPage(document.querySelector('#welcome .start')!)
  closeHome()
  let linked = linkedPlace()
  if (!linked) {
    linked = { docId: await createDocument(), branch: MAIN }
    history.replaceState(null, '', `#${linked.docId}`)
  }
  const { docId, branch } = linked
  // Every branch has its own copy, unfinished note and lock on this device.
  const place = placeOf(docId, branch)
  if (!(await claimDocument(place))) return notice('Already open in another tab. Close that tab, then try again.')

  const doc = createDoc()
  const stored = await keepOnDevice(place, doc)
  if (!stored) notice('This browser cannot save the document. Text typed offline is lost if you close this page.')

  const recorder = new Recorder(doc, { author, docId, branch, storage: localStore })
  recorder.recover()
  const owner = (await ownerKeys.get(docId).catch(() => undefined)) ?? null

  show('app')
  const ink = session.account.user?.ink
  if (ink !== undefined) useInks({ [author]: ink })
  setText('author', author)
  element('author').className = inkOf(author)
  element('account-open').className = inkOf(author)
  element('account-open').dataset.initial = initialOf(author)
  const presence = new PresenceClient(doc, author)
  presence.watch(() => showPeople(presence))
  const access = new Access({
    docId,
    branch,
    ownerKey: owner,
    opened: textOf(doc).length > 0 || (branch !== MAIN && notesOf(doc).size > 0),
    ask: (ask) => sync.ask(ask),
    mayClaim: () => session.signedIn,
    onChange: () => applyAccess(),
  })
  await access.load()

  const onPick: OnPick = (clash, text) => void clashes.pick(clash, text).then((done) => done && forgetUndo(view)).catch(console.error)
  const view = createEditor(element('editor'), doc, { onPick: null, presence, onToolbar: (view, tools) => editorMenus({ view, tools, recent, place, who: () => who(), replay: () => replay(), contributions: () => contributions(), publish: () => publisher.open(), mayPublish: () => branch === MAIN && access.role === 'owner', handOver: () => files.save(), bringIn: () => files.choose(), branches: () => branches.all(), mayBranch: () => access.online && access.mayBranch, writing: () => writing }) })
  // On the way from another branch, the picture of its text stays until the text itself is here.
  let landed = false
  const land = () => {
    if (!landed) landPage(element('editor'), document.querySelector('.desk')!)
    landed = true
  }
  takeOpened(view, docId)
  if (!landTrip || textOf(doc).length) land()
  else setTimeout(land, 2500)
  const opinions = (may: boolean): Opinions => ({
    supporters: (clash, text) => supportersOf(doc, clash, text),
    prefer: may ? (clash, text) => prefer(doc, author, clash, text) : null,
  })
  let saying = false
  setOpinions(view, opinions(saying))
  const markPlaces = overview(view, doc, presence, document.querySelector('.desk')!, document.querySelector('.overview')!)
  const showSaved = savedPanel(!!stored)
  const writing: WritingCheck = writingCheck({ view, doc, presence, author, storage: localStore, mayUse: () => access.mayWrite })
  const policy = new OwnerPolicy(doc, docId)
  const clashes = watchClashes({
    doc,
    recorder,
    policy,
    signer: () => access.signer,
    onChange: (found) => {
      view.dispatch({ effects: setClashes.of(found) })
      review.look(found)
      markPlaces()
      open = found
      writing.refresh()
      showTitle()
      setText('clash-count', countText(found, !!access.signer))
      show('clash-previous', found.filter((clash) => !clash.duplicates).length > 1)
    },
  })
  element('clash-previous').addEventListener('click', () => goToClash(view, -1))
  element('clash-next').addEventListener('click', () => goToClash(view, 1))
  showHistory(element<HTMLDetailsElement>('history'), element('history-list'), doc, policy)
  const replay = replayWindow(doc, policy)
  const who = whoWindow(view, doc, policy)
  const contributions = contributionsWindow(doc)
  element('replay-open').addEventListener('click', replay)
  element('who-open').addEventListener('click', who)
  const away = watchAway(author, doc, () => open)
  const commits = commitsPanel({ doc, recorder, policy, mayWrite: () => access.mayWrite, branches: () => access.branches, edit: (work) => editText(view, work) })
  if (owner && !access.keyRetired) {
    announceOwner(doc, owner, author, NOTE)
    offerBackup(owner)
  } else offerKeyFile(docId)
  let loaded = false // true once the server's copy has arrived
  const review = reviewPanel({
    doc,
    view,
    recorder,
    policy,
    storage: localStore,
    slot: `reviewed:${place}`,
    mayReview: () => !!access.signer,
    mayWrite: () => access.mayWrite,
    loaded: () => loaded,
  })
  watchNews(author, doc, policy, () => loaded)
  const describe = () => void describeOwner(doc, docId, access, loaded).catch(console.error)
  metaOf(doc).observe(describe)

  const panel = peoplePanel(access, (ask) => sync.ask(ask), () => (branch === MAIN ? textOf(doc).toString() : null))
  /** Waits a moment for the server to have everything typed so far. It stays on this device either way. */
  const settled = async () => {
    sync.flush()
    for (let tries = 0; status === 'saving' && tries < 30; tries++) await new Promise((r) => setTimeout(r, 100))
  }
  const askAfterSending = (ask: Ask) => {
    sync.flush()
    sync.ask(ask)
  }
  const publisher = publishWindow({
    text: textOf(doc),
    state: () => access.state,
    online: () => access.online,
    clashes: () => open.filter((clash) => !clash.duplicates).length,
    settled,
    saved: () => status === 'saved',
    ask: askAfterSending,
  })
  const files = handover({
    doc,
    recorder,
    docId,
    branch,
    branches: () => access.branches,
    mayWrite: () => access.mayWrite,
    settles: () => !!access.signer || (!!access.role && may(access.role, 'settle')),
    title: () => textOf(doc).toString(),
  })
  const texts = new BranchTexts(askAfterSending)
  const merging = mergeWindow({ recorder, texts, docId, page: view, here: branch, access, ask: askAfterSending, settled, onMerged: () => forgetUndo(view) })
  const branches = branchesPanel({
    docId,
    here: branch,
    access,
    ask: askAfterSending,
    settled,
    merge: merging.start,
    texts,
  })
  const requests = requestsPanel({ here: branch, access, ask: askAfterSending, review: branches.review })
  const notes = messages({
    doc,
    docId,
    branch,
    me: author,
    access,
    ask: (ask) => sync.ask(ask),
    go: branches.go,
    signIn: () => (session.signedIn ? null : () => openSignIn('enter')),
    startAgain: async () => {
      await stored?.forget() // first: a copy that stayed would be sent again
      sync.ask({ ask: 'seen' })
      location.reload()
    },
  })
  let readable = false
  let open: Clash[] = []
  const shownText = () => withVersions(textOf(doc).toString(), open)
  /** The first line is the title, in the bar and on the browser tab. */
  const showTitle = () => {
    const title = readable ? titleOf(shownText()) : ''
    setText('title', title || (readable ? 'Untitled document' : 'Variorum'))
    document.title = title ? `${title} - ${SITE}` : SITE
    if (listed && title !== listedAs) recent.retitle(place, (listedAs = title), wordsAfterTitle(shownText()))
    // The small picture of the page on the opening page. Nobody sees it now, so it need not follow every letter.
    clearTimeout(pictured)
    pictured = setTimeout(keepPicture, 1000)
  }
  let pictured: ReturnType<typeof setTimeout> | undefined
  const keepPicture = () => void (listed && recent.retitle(place, listedAs, wordsAfterTitle(shownText())))
  addEventListener('pagehide', keepPicture)
  /** Keeps the document on this device's list, for as long as this person may read it. */
  let listed: boolean | null = null
  let listedAs = ''
  const list = () => {
    const now = access.state ? may(access.state.you.role, 'read') && !access.state.noBranch : readable
    if (now === listed) return
    listed = now
    if (now) recent.opened(place, (listedAs = titleOf(shownText())), wordsAfterTitle(shownText()))
    else recent.forget(place)
  }
  // While something clashes, wait for the next look at the clashes, as these places have moved.
  textOf(doc).observe(() => open.length || showTitle())
  let picking = false
  /** Makes the whole page match what this person may do. */
  function applyAccess(): void {
    // A page that cannot be typed on yet cannot have the cursor either.
    const opens = access.mayWrite && view.state.readOnly && document.activeElement === document.body
    setEditable(view, access.mayWrite)
    if (opens) view.focus()
    element('tools').classList.toggle('view-only', !access.mayWrite)
    // Whoever only suggests types on a copy of their own, where an opinion would reach nobody.
    const maySay = access.mayWrite && !access.suggests
    if (saying !== maySay) {
      setOpinions(view, opinions((saying = maySay)))
      clashes.look()
    }
    if (picking !== !!access.signer) {
      picking = !!access.signer
      setPicker(view, picking ? onPick : null)
      clashes.look()
    }
    if (access.state) {
      useInks(access.state.inks ?? {})
      presence.names = new Map(access.state.here.map(({ connection, name }) => [connection, name]))
      sync.setHeld(!may(access.state.you.role, 'read') || access.state.noBranch)
      void renewSession(access.state.you.id)
    }
    // Text already on this device stays readable, but an empty page would look like an empty document.
    readable = access.mayRead || (!access.missing && textOf(doc).length > 0)
    for (const id of ['editor', 'tools', 'menus', 'place', 'count']) show(id, readable)
    list()
    showTitle()
    describe()
    panel.update()
    commits.update()
    review.update()
    branches.update()
    requests.update()
    notes.update()
    publisher.update()
    writing.update()
    showStatus(status)
  }

  const statusText = (now: SyncStatus): string => {
    if (now === 'held') return access.missing ? 'No such branch' : 'No access'
    if (now === 'offline') return stored ? 'Offline, saved on this device' : 'Offline, not saved'
    if (!access.mayWrite) return 'View only'
    return now === 'saving' ? 'Saving...' : 'All changes saved'
  }
  const showBadge = offlineBadge()
  let status: SyncStatus = 'offline'
  function showStatus(now: SyncStatus): void {
    status = now
    setText('status', statusText(now))
    showSaved(now)
    showBadge(now, statusText(now))
    element('bar').dataset.status = now
    access.online = now === 'saving' || now === 'saved'
    branches.update()
    requests.update()
    // These say or offer something else while offline.
    notes.update()
    publisher.update()
  }
  let turnedAway = false
  const address = new URL(`/ws/${docId}${location.search}`, location.href)
  address.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  if (branch !== MAIN) address.searchParams.set('branch', branch)
  const code = linkCodeFor(docId)
  if (code) address.searchParams.set('link', code)
  const sync = new SyncClient(doc, recorder, address.href, {
    presence,
    // A guest the server turns away would otherwise only see "Offline".
    prepare: () => session.ensure(author).then(
      () => {
        if (turnedAway) show('notice', false)
        turnedAway = false
      },
      (error: unknown) => {
        if (error instanceof Refused && error.trouble === 'many') {
          turnedAway = true
          notice('Too many new guests have joined from your network in the last hour. Wait a while and try again, or sign in with an account you already have.')
        }
        throw error
      },
    ),
    onServer: (message) => {
      access.receive(message)
      // Once it has let this person in, the code is not needed again. Until then it is kept, for signing in.
      if (code && 'state' in message && may(message.state.you.role, 'read')) {
        forgetLinkCode(docId)
        sync.dropLink()
      }
      branches.receive(message)
      if ('invite' in message) panel.invited(message.invite)
      if ('activity' in message) panel.activity(message.activity)
      if ('publish' in message) publisher.answered(message.publish)
    },
    onProposal: (change) => notes.preview(change),
    onBranch: (source) => texts.receive(source),
    onStatus: (now) => {
      showStatus(now)
      if (now === 'offline') away.left()
      if (now === 'saved') away.back()
      if (now === 'held') land()
      if (now !== 'saved' || loaded) return
      loaded = true
      writing.synced()
      land()
      clashes.look()
      describe()
    },
  })
  /** The server did not recognise this browser, for example because its cookies were cleared. */
  let renewed = false
  async function renewSession(known: string | null): Promise<void> {
    const { user } = session.account
    if (known || !user || renewed) return
    renewed = true // once is enough: a browser that refuses cookies must not go round in circles
    session.forget()
    if (user.guest) {
      sync.disconnect()
      sync.connect() // as a new guest
    } else notice('You have been signed out. Sign in again to use your own access to this document.')
    showAccount()
  }
  applyAccess()
  showAccount()
  addEventListener('offline', () => sync.networkLost())
  addEventListener('online', () => sync.networkBack())
  sync.connect()
  view.focus()
}

/** Who this person is to the server, beside the text. */
function showAccount(): void {
  const { account: { user }, signedIn } = session
  setText('account', signedIn ? `Signed in as ${user!.email ?? user!.username ?? user!.name}` : 'You are a guest.')
  show('sign-out', signedIn)
  show('account-settings', signedIn)
  show('account-sign-in', !signedIn)
  show('change-name', !signedIn) // someone with an account changes it there
}

/** Who else has the document open now. */
function showPeople(presence: PresenceClient): void {
  const names = [...new Set([...presence.others.values()].map(({ name }) => name))].sort()
  const shown = [...element('people').children].map((person) => person.textContent)
  if (names.join('\n') === shown.join('\n')) return // screen readers would announce it again
  element('people').replaceChildren(...names.map((name) => {
    const person = make('li', `${inkOf(name)}${shown.includes(name) ? '' : ' joins'}`, name)
    person.dataset.initial = initialOf(name) // shown instead of the name while many are here
    return person
  }))
}

function countText(clashes: Clash[], maySettle: boolean): string {
  const count = clashes.filter((clash) => !clash.duplicates).length
  if (!count) return ''
  const places = count === 1 ? '1 place' : `${count} places`
  return `${places} where people wrote different things. ${maySettle ? 'Choose a version.' : 'The owner will choose.'}`
}

/** A copy of the owner key brings a document back to someone who lost their account. */
function offerBackup(owner: KeptOwner): void {
  show('spare', !owner.backedUp)
  element('back-up').addEventListener('click', () => {
    backUp(owner).then(
      () => show('spare', false),
      () => setText('owner-text', 'The key file could not be saved. Please try again.'),
    )
  })
}

/** Says who can settle clashes, or that nobody can. */
async function describeOwner(doc: Y.Doc, docId: string, access: Access, loaded: boolean): Promise<void> {
  const name = access.ownerName ?? (await ownerName(doc, docId))
  const { role, ownerKey } = access
  const settles = !!ownerKey || (!!role && may(role, 'settle'))
  // Whoever decides sees a page with more on it than whoever writes.
  element('app').classList.toggle('decides', settles)
  setText('role', role === 'coowner' ? 'Co-owner' : settles ? 'Owner' : role && may(role, 'write') ? 'Editor' : role && may(role, 'suggest') ? 'Suggester' : '')
  show('owner', settles)
  show('guest', !settles)
  show('backup-part', !!ownerKey)
  show('claim', !access.keyRetired)
  setText('owner-text', role === 'coowner' ? `You are a co-owner. The owner is ${name}.` : session.signedIn ? 'You are the owner, on every device where you sign in.' : 'This device holds the owner key, so it can settle clashes.')
  if (name !== null) setText('guest-text', `Owner: ${name}. Only the owner and co-owners can settle clashes.`)
  else if (loaded) {
    setText('guest-text', 'No owner found yet. If you made this document, open it on the device you made it on. If that device shows this message too, the document has no owner and its clashes cannot be settled. Choose "New document" to start one that you own.')
  }
}

function offerKeyFile(docId: string): void {
  const input = element<HTMLInputElement>('key-file')
  input.addEventListener('change', async () => {
    const file = input.files?.[0]
    if (!file) return
    if (await restore(file, docId).catch(() => false)) location.reload()
    else setText('claim-result', 'That is not the owner key of this document.')
    input.value = ''
  })
}

const run = (author: string) =>
  start(author).catch((error: unknown) => {
    console.error(error)
    notice('The document could not be opened.')
  })

async function askName(): Promise<void> {
  const linked = linkedPlace()
  openHome(recent, !!linked)
  const { user, google } = await session.refresh(3000)
  const { signedIn } = session
  element<HTMLInputElement>('name').value = localStore.getItem(NAME) ?? user?.name ?? ''
  signName()
  show('signed-in', signedIn)
  setText('signed-in-email', user?.email ?? user?.name ?? '')
  show('sign-in', !signedIn)
  show('sign-in-link', google)
  element<HTMLAnchorElement>('sign-in-link').href = session.googleLink(place())
  // A document has to belong to someone who can be found again, so guests can open one but not make one.
  setText('sign-in-text', linked ? 'Or, if its owner allows guests:' : 'Making a document needs an account, so that you can always come back to it.')
  show('name-fields', !!linked || signedIn)
  if (!linked) setText('open', 'New document')
  show('join')
  if (matchMedia('(hover: hover)').matches) element('name').focus({ preventScroll: true }) // on a phone the keyboard would cover the page
}

element('join').addEventListener('submit', (event) => {
  event.preventDefault()
  const author = element<HTMLInputElement>('name').value.trim()
  if (!author) return
  localStore.setItem(NAME, author)
  void run(author)
})
element('sign-in-open').addEventListener('click', () => openSignIn('enter'))
element('create-open').addEventListener('click', () => openSignIn('create'))
element('account-sign-in').addEventListener('click', () => openSignIn('enter'))
element('account-settings').addEventListener('click', () => openAccount())
element('try-again').addEventListener('click', () => location.reload())
element('change-name').addEventListener('click', () => {
  localStore.removeItem(NAME)
  location.reload()
})
for (const id of ['sign-out', 'sign-out-first']) {
  element(id).addEventListener('click', () => {
    localStore.removeItem(NAME)
    session.signOut().then(
      () => {
        recent.clear() // the next person at this computer should not see it
        location.reload()
      },
      () => notice('You can only sign out while you are online.'),
    )
  })
}
element('copy-link').addEventListener('click', () => {
  const link = new URL(location.href)
  link.searchParams.delete('device') // it only means something in this browser
  navigator.clipboard.writeText(link.href).then(
    () => {
      setText('copy-link', 'Link copied')
      element('copy-link').classList.add('done')
      setTimeout(() => {
        setText('copy-link', 'Copy link')
        element('copy-link').classList.remove('done')
      }, 2000)
    },
    () => prompt('Copy this link:', link.href), // the browser refused
  )
})
element<HTMLAnchorElement>('home').href = location.pathname + location.search
element('account-menu').addEventListener('beforetoggle', () => placeUnder(element('account-open'), element('account-menu'), 'right'))
element('key-reminder').addEventListener('click', () => element('back-up').click())
element('new-document').addEventListener('click', () => {
  history.pushState(null, '', location.pathname + location.search) // the back button returns to this document
  location.reload()
})
element('reload').addEventListener('click', () => location.reload())
// Opening another document's link in the same tab only changes the hash, so load it properly.
addEventListener('hashchange', () => location.reload())

if (import.meta.env.PROD) {
  keepAppUpToDate(() => show('update'))
  showReady()
}

async function open(): Promise<void> {
  if (!window.isSecureContext) return notice('This page needs https:// or localhost to work.')
  // Coming back from Google. The address says what became of it.
  const address = new URL(location.href)
  const outcome = address.searchParams.get('sign-in')
  if (outcome) {
    address.searchParams.delete('sign-in')
    history.replaceState(null, '', address)
    if (outcome === 'join') {
      await askName()
      return openSignIn('join')
    }
    if (outcome === 'done' || outcome === 'new') {
      const { user } = await session.refresh()
      if (user) localStore.setItem(NAME, user.name)
      if (user && outcome === 'new') openSignIn('welcome') // the first time: a username, so that people can invite them
    } else if (outcome === 'linked') openAccount('Google now signs you in to this account too.')
    else notice(outcome === 'google-taken' ? 'That Google account already signs in to another account here, so it was not added.' : outcome === 'many' ? 'Too many new people from this network. Try again in an hour.' : 'You could not be signed in. Please try again.')
  }
  const known = localStore.getItem(NAME)
  if (known && linkedPlace()) return run(known)
  await askName()
}
void open()
