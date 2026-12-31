// Accounts and roles in real browsers: signing in, the owner's second device, roles that change while a page is
// open, waiting to be let in, offline changes that the owner accepts or rejects, the activity log, giving a document
// away, and deleting it.
// Usage: node tests/browser/people.ts [folder for screenshots]
import type { BrowserContext, Page } from 'playwright-core'
import { StandInGoogle, type GooglePerson } from '../server/google.ts'
import { Checks, LocalServer } from '../server/local.ts'
import { clashesOn, hasStatus, hasText, join, launch, OFFLINE, openToAll, replaceLast, SAVED, textIn, typeAtEnd, watch } from './page.ts'

const google = new StandInGoogle(8820)
const server = new LocalServer(8810, undefined, google.settings)
const checks = new Checks()
const check = checks.check.bind(checks)
await Promise.all([google.start(), server.start()])
const browser = await launch()
const shots = process.argv[2]
const picture = async (page: Page, name: string) => void (shots && (await page.screenshot({ path: `${shots}/${name}.png` })))

let queue: Promise<unknown> = Promise.resolve() // sign-ins, one at a time
const PRAVEEN: GooglePerson = { sub: '1', name: 'Praveen', email: 'praveen@example.com' }
const newPage = async (options = {}) => (await browser.newContext(options)).newPage()
const known = new Set<string>()
/** A new Google account is asked for a username first. These stories are not about it. */
async function skipUsername(page: Page, person: GooglePerson): Promise<void> {
  if (known.has(person.sub)) return
  known.add(person.sub)
  await page.click('#welcome-skip')
}
/** Signs in from the opening page, whichever document it is for. Only one at a time: the stand-in has one `next`. */
async function signIn(page: Page, person: GooglePerson, address: string): Promise<Page> {
  watch(page, person.name, check)
  await page.goto(address)
  google.next = person
  await page.click('#sign-in-link')
  await page.waitForURL((url) => url.origin === new URL(server.site).origin && !url.search.includes('sign-in'))
  await skipUsername(page, person)
  return page
}
const isReadOnly = (page: Page) => page.waitForFunction(() => document.querySelector('.cm-content')?.getAttribute('contenteditable') === 'false')
const isEditable = (page: Page) => page.waitForFunction(() => document.querySelector('.cm-content')?.getAttribute('contenteditable') === 'true')
const banner = async (page: Page, part: string) => {
  await page.waitForFunction((t) => document.getElementById('banner')?.textContent?.includes(t), part)
  return true
}
/** Chooses a role in the owner's People window. */
async function give(owner: Page, name: string, role: string): Promise<void> {
  await owner.click('#people-open')
  await owner.selectOption(`#everyone li:has-text("${name}") select`, { label: role })
  await owner.click('#people-close')
}

try {
  const owner = await signIn(await newPage(), PRAVEEN, server.site)
  await owner.waitForSelector('#join:not([hidden])')
  check('signed in, the page knows the name', await owner.inputValue('#name'), 'Praveen')
  await owner.click('#open')
  await hasStatus(owner, SAVED)
  const link = owner.url()
  await typeAtEnd(owner, 'Boats: 5')

  const guestHome = await newPage()
  watch(guestHome, 'a guest', check)
  await guestHome.goto(server.site)
  await guestHome.waitForSelector('#sign-in:not([hidden])')
  check('a guest is asked to sign in before making a document', await guestHome.locator('#name').isVisible(), false)
  await picture(guestHome, 'home')

  // Private until the owner says otherwise.
  const early = await newPage()
  watch(early, 'Early', check)
  await early.goto(link)
  await early.fill('#name', 'Early')
  await early.click('#open')
  check('a new document asks guests to sign in', await banner(early, 'asks everyone to sign in'), true)
  check('and shows them no text', await early.locator('#editor').isVisible(), false)
  await openToAll(owner)
  await hasText(early, 'Boats: 5')
  await early.close()

  // The same person on another device, with no key file.
  const phone = await signIn(await newPage({ viewport: { width: 390, height: 780 } }), PRAVEEN, link)
  await hasText(phone, 'Boats: 5')
  await phone.waitForFunction(() => document.getElementById('owner-text')?.textContent?.startsWith('You are the owner'))
  check('signing in on a second device makes it the owner\'s too', await phone.locator('#guest').isVisible(), false)

  await Promise.all([settling(owner, phone, link), waitingAndBlocked(), offlineChanges(), handingOver()])
} catch (error) {
  check('no errors', error instanceof Error ? error.stack : error, 'none')
  console.log(server.output.slice(-600))
} finally {
  await browser.close()
  google.stop()
}
checks.finish()

/** The second device settles a clash, which every other device accepts. Then the guests' role changes. */
async function settling(owner: Page, phone: Page, link: string): Promise<void> {
  const asha = await join(await newPage(), 'Asha', link, check)
  await hasText(asha, 'Boats: 5')
  await Promise.all([asha, owner].map((page) => hasStatus(page, SAVED)))
  await asha.context().setOffline(true)
  await hasStatus(asha, OFFLINE)
  await replaceLast(asha, '6')
  await replaceLast(owner, '7')
  await hasStatus(owner, SAVED)
  await asha.context().setOffline(false)
  await Promise.all([owner, phone, asha].map((page) => page.waitForSelector('.clash')))
  check('the clash shows both versions', await clashesOn(phone), 'Asha: 6 | Praveen: 7')
  check('a guest has no buttons', await asha.locator('.clash button').count(), 0)
  await picture(phone, 'phone-clash')
  await phone.click('.clash .version:has-text("6")')
  await Promise.all([owner, phone, asha].map((page) => hasText(page, 'Boats: 6')))
  check('the second device settled it for everyone', String(await Promise.all([owner, phone, asha].map(clashesOn))), ',,')

  await owner.click('#people-open')
  check('the window names the owner', (await owner.locator('.owner-card p').first().innerText()).trim(), 'Owner: Praveen praveen@example.com')
  await owner.waitForSelector('#everyone li:has-text("Asha")')
  await picture(owner, 'people')
  await owner.selectOption('#access-rule', 'view')
  await isReadOnly(asha)
  await owner.click('#people-close')
  check('a viewer is told so', await banner(asha, 'You can read this document, but not change it'), true)
  check('and sees no formatting tools', await asha.locator('#tools [aria-label="Bold"]').isVisible(), false)
  check('but can still search', await asha.locator('#tools [aria-label="Find and replace"]').isVisible(), true)
  await asha.locator('.cm-content').focus()
  await asha.keyboard.press('Control+End')
  await asha.keyboard.type('nope')
  await asha.keyboard.press('Control+b')
  await asha.keyboard.press('Control+z')
  await asha.keyboard.press('Delete')
  await asha.waitForTimeout(300)
  check('typing, formatting and undo do nothing', await textIn(asha), 'Boats: 6')
  await typeAtEnd(owner, ' red')
  await hasText(asha, 'Boats: 6 red')
  await picture(asha, 'viewer')
  await asha.context().setOffline(true)
  await hasStatus(asha, OFFLINE)
  await asha.waitForTimeout(100)
  check('offline they still cannot type', await asha.locator('.cm-content').getAttribute('contenteditable'), 'false')
  await asha.context().setOffline(false)
  await hasStatus(asha, 'View only')

  await give(owner, 'Asha', 'Co-owner')
  await isEditable(asha)
  await asha.waitForFunction(() => document.getElementById('owner-text')?.textContent?.startsWith('You are a co-owner. The owner is Praveen'))
  await replaceLast(asha, 'D')
  await Promise.all([owner, phone].map((page) => hasText(page, 'Boats: 6 reD')))
  check('a new co-owner can type at once', await textIn(owner), 'Boats: 6 reD')
}

/** Its own document, so that the stories can run side by side. */
async function ownDocument(name: string, text: string): Promise<{ owner: Page; link: string }> {
  const context: BrowserContext = await browser.newContext()
  const owner = await signInQuietly(context, { sub: name, name, email: `${name.toLowerCase()}@example.com` })
  await owner.click('#open')
  await hasStatus(owner, SAVED)
  await typeAtEnd(owner, text)
  return { owner, link: owner.url() }
}
function signInQuietly(context: BrowserContext, person: GooglePerson): Promise<Page> {
  const turn = queue.then(async () => signIn(await context.newPage(), person, server.site))
  queue = turn
  return turn
}

async function waitingAndBlocked(): Promise<void> {
  const { owner, link } = await ownDocument('Meera', 'secret plans')
  await owner.click('#people-open')
  await owner.check('#access-guests')
  await owner.waitForFunction(() => document.getElementById('rules-note')?.textContent?.includes('A guest can call themselves anything'))
  const ravi = await newPage()
  watch(ravi, 'Ravi', check)
  await ravi.goto(link)
  await ravi.fill('#name', 'Ravi')
  await ravi.click('#open')
  await hasStatus(ravi, 'No access')
  check('someone new has to wait', await banner(ravi, 'Meera has to let you in'), true)
  check('and sees no text', await ravi.locator('#editor').isVisible(), false)
  await picture(ravi, 'waiting')
  check('nor tools for it', await ravi.locator('#tools').isVisible(), false)
  await owner.click('#everyone li:has-text("Ravi") button:has-text("Let them edit")')
  await hasText(ravi, 'secret plans')
  await isEditable(ravi)
  check('the page opens by itself once let in', await ravi.locator('#editor').isVisible(), true)
  await owner.click('#people-close')
  await typeAtEnd(ravi, '!')
  await hasText(owner, 'secret plans!')
  await give(owner, 'Ravi', 'No access')
  await hasStatus(ravi, 'No access')
  check('someone removed is told', await banner(ravi, 'Meera has removed your access'), true)
  await typeAtEnd(owner, ' More')
  await hasStatus(owner, SAVED)
  await ravi.waitForTimeout(300)
  check('and gets nothing new', await textIn(ravi), 'secret plans!')
  check('nor is it on their list of documents', await listed(ravi), '')
  check('unlike on the owner\'s', await listed(owner), 'secret plans! More')

  // Guests are turned away, with a way to sign in.
  await owner.click('#people-open')
  await owner.selectOption('#access-rule', 'invited')
  await owner.uncheck('#access-guests')
  await owner.fill('#invite-email', 'Diya@example.com')
  await owner.click('#invite button')
  await owner.waitForSelector('#everyone li:has-text("diya@example.com")')
  const diya = await newPage()
  watch(diya, 'Diya', check)
  await diya.goto(link)
  await diya.fill('#name', 'Diya')
  await diya.click('#open')
  check('a guest is asked to sign in', await banner(diya, 'asks everyone to sign in'), true)
  queue = queue.then(async () => {
    google.next = { sub: 'd', name: 'Diya', email: 'diya@example.com' }
    await diya.click('#banner button:has-text("Sign in")')
    await diya.click('#window-google-link')
    await skipUsername(diya, google.next)
    await hasText(diya, 'secret plans! More')
  })
  await queue
  await isEditable(diya)
  check('someone invited can edit after signing in', await diya.locator('#account').innerText(), 'Signed in as diya@example.com')
  check('and finds it on their list', await listed(diya), 'secret plans! More')
  await diya.click('#account-open')
  await diya.click('#sign-out')
  await diya.waitForSelector('#join:not([hidden])')
  check('signing out clears the list', await listed(diya), '')
}

/** Someone asks to be let in, the owner gives the document to them, and they delete it and bring it back. */
async function handingOver(): Promise<void> {
  const { owner, link } = await ownDocument('Isha', 'Boats ahoy')
  const tara = await signInQuietly(await browser.newContext(), { sub: 'tara', name: 'Tara', email: 'tara@example.com' })
  await tara.goto(link)
  await hasStatus(tara, 'No access')
  await owner.waitForSelector('#asking section')
  check('the owner is told who asks to open it', await owner.locator('#asking p').innerText(), 'Tara asks to open this document (tara@example.com).')
  check('and the People button counts them', await owner.getAttribute('#people-open', 'data-count'), '1')
  await picture(owner, 'asking')
  await owner.click('#asking button:has-text("Let them edit")')
  await hasText(tara, 'Boats ahoy')
  await isEditable(tara)
  await owner.waitForSelector('#asking', { state: 'hidden' })
  check('once let in, the count goes', await owner.getAttribute('#people-open', 'data-count'), null)

  const log = async (page: Page, lines: number) => {
    await page.waitForFunction((n) => document.querySelectorAll('#activity li').length >= n, lines)
    return (await page.locator('#activity li span').allInnerTexts()).slice(0, lines).join(' | ')
  }
  await owner.click('#people-open')
  check('the log says what happened, newest first', await log(owner, 2), 'Isha let Tara edit. | Isha became the owner.')
  check('each line has a time', await owner.locator('#activity li time').first().getAttribute('datetime') !== null, true)

  await owner.selectOption('#transfer-to', { label: 'Tara (tara@example.com)' })
  await owner.click('#transfer-button')
  check('giving it away asks once more', await owner.innerText('#transfer-button'), 'Yes, make Tara the owner')
  await picture(owner, 'transfer')
  await owner.click('#transfer-button')
  await owner.waitForSelector('#hand-over', { state: 'hidden' })
  check('then the owner before is a co-owner', await owner.innerText('#your-role'), 'You are a co-owner. You can edit, settle clashes, and accept or reject offline changes.')
  await owner.click('#people-close')

  await tara.click('#people-open')
  check('and the new owner can give it away or delete it', await tara.locator('#hand-over').isVisible(), true)
  await tara.fill('#delete-title', 'Boats')
  check('delete waits for the whole title', await tara.isDisabled('#delete-button'), true)
  await tara.fill('#delete-title', ' boats AHOY ')
  await picture(tara, 'delete')
  await tara.click('#delete-button')
  check('the others are told it was deleted', await banner(owner, 'This document was deleted by its owner'), true)
  check('and the owner how to bring it back', await banner(tara, 'You deleted this document'), true)
  await tara.click('#banner button:has-text("Restore")')
  await isEditable(owner)
  await typeAtEnd(owner, '!')
  await hasText(tara, 'Boats ahoy!')
  await tara.click('#people-open')
  check('the new owner sees all of it', await log(tara, 4), 'Tara restored the document. | Tara deleted the document. | Isha made Tara the owner. | Isha let Tara edit.')
  await tara.click('#people-close')
}

/** The recent documents on this browser's opening page. */
async function listed(page: Page): Promise<string> {
  const home = await page.context().newPage()
  await home.goto(server.site)
  await home.waitForSelector('#join:not([hidden])')
  const names = await home.locator('#recent-list .name').allInnerTexts()
  await home.close()
  return names.join()
}

async function offlineChanges(): Promise<void> {
  const { owner, link } = await ownDocument('Kabir', 'we have boats')
  await openToAll(owner)
  const [zoya, omar] = [await join(await newPage(), 'Zoya', link, check), await join(await newPage(), 'Omar', link, check)]
  for (const page of [zoya, omar]) {
    await hasText(page, 'we have boats')
    await page.context().setOffline(true)
    await hasStatus(page, OFFLINE)
  }
  await give(owner, 'Zoya', 'Can view')
  await give(owner, 'Omar', 'No access')
  await typeAtEnd(zoya, ' and oars')
  await typeAtEnd(omar, ' to sell')
  for (const page of [zoya, omar]) await page.context().setOffline(false)
  check('offline changes are explained', (await Promise.all([zoya, omar].map((page) => banner(page, 'Kabir has been sent those changes')))).join(), 'true,true')
  await isReadOnly(zoya)
  check('their text is still on their screen', `${await textIn(zoya)}, ${await textIn(omar)}`, 'we have boats and oars, we have boats to sell')
  check('and not in the document', await textIn(owner), 'we have boats')

  const waiting = owner.locator('#proposals section')
  await waiting.nth(1).waitFor()
  await waiting.filter({ hasText: 'Zoya' }).locator('button').click()
  await owner.waitForSelector('.preview .main')
  check('the owner sees what would change', (await owner.locator('.preview li').innerText()).replace(/\s+/g, ' '), 'Zoya while offline Typed and oars')
  await picture(owner, 'proposal')
  await owner.click('.preview .main')
  await hasText(owner, 'we have boats and oars')
  check('accepted changes join the document', await banner(zoya, 'Kabir accepted the changes'), true)
  await zoya.click('#banner button')
  await banner(zoya, 'You can read this document')

  await waiting.filter({ hasText: 'Omar' }).locator('button').click()
  await owner.click('.preview button:has-text("Reject")')
  check('rejected changes are explained', await banner(omar, 'Kabir did not accept'), true)
  await omar.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await omar.click('#banner button:has-text("Copy my text")')
  await omar.waitForSelector('#banner button:has-text("Copied")')
  check('and can be copied', await omar.evaluate(() => navigator.clipboard.readText()), 'we have boats to sell')
  await picture(omar, 'rejected')
  await give(owner, 'Omar', 'Can edit')
  await omar.waitForFunction(() => document.getElementById('status')?.textContent === 'View only')
  check('they still have to decide first', await textIn(omar) !== 'we have boats and oars', true)
  await omar.click('#banner button:has-text("Go back")')
  await hasText(omar, 'we have boats and oars')
  await hasStatus(omar, SAVED)
  await typeAtEnd(omar, ', cheap')
  await hasText(owner, 'we have boats and oars, cheap')
  check('then they can go on from the shared version', await textIn(owner), 'we have boats and oars, cheap')
}
