// Commits in real browsers: committing, comparing and restoring, online, offline and as a viewer.
// Usage: node tests/browser/commits.ts [folder for screenshots]
import type { Page } from 'playwright-core'
import { Checks, LocalServer } from '../server/local.ts'
import { appIsStored, hasStatus, hasText, join, launch, OFFLINE, replaceLast, SAVED, textIn, typeAtEnd } from './page.ts'

const server = new LocalServer(8814)
const checks = new Checks()
const check = checks.check.bind(checks)
await server.start()
const browser = await launch()
const shots = process.argv[2]
const picture = async (page: Page, name: string) => void (shots && (await page.screenshot({ path: `${shots}/${name}.png` })))
const newPage = async (options = {}) => (await browser.newContext(options)).newPage()

const openPanel = async (page: Page) => {
  if (!(await page.locator('#commits').getAttribute('open').then((open) => open !== null))) await page.click('#commits > summary')
}
const says = (page: Page, id: string, part: string) => page.waitForFunction(([i, t]) => document.getElementById(i!)?.textContent?.includes(t!), [id, part])
async function commit(page: Page, message: string): Promise<void> {
  await page.fill('#commit-message', message)
  await page.press('#commit-message', 'Enter')
}
/** Newest first. */
const listOn = async (page: Page) => (await page.locator('#commit-list .message').allInnerTexts()).join(' | ')
const hasList = (page: Page, list: string) =>
  page.waitForFunction((t) => [...document.querySelectorAll<HTMLElement>('#commit-list .message')].map((m) => m.innerText).join(' | ') === t, list)
const comparison = async (page: Page) => (await page.locator('#compare-text').innerText()).trim()
const press = (page: Page, message: string, button: string) => page.locator('#commit-list li', { has: page.getByText(message, { exact: true }) }).getByText(button).click()

try {
  const owner = await join(await newPage(), 'Owner', server.site, check)
  const link = owner.url()
  await typeAtEnd(owner, 'Boats: five')
  const asha = await join(await newPage({ viewport: { width: 390, height: 780 } }), 'Asha', link, check)
  await hasText(asha, 'Boats: five')
  for (const page of [owner, asha]) await openPanel(page)

  await commit(owner, 'First draft')
  await hasList(asha, 'First draft')
  check('a commit reaches everyone', await asha.locator('#commit-list li strong').innerText(), 'Owner')
  await commit(owner, 'Again')
  await says(owner, 'commit-result', 'Nothing has changed')
  check('nothing to commit, so no commit', await listOn(owner), 'First draft')

  // Offline, with a reload: the commit is kept, and is sent later.
  await hasStatus(asha, SAVED)
  await appIsStored(asha)
  await asha.reload() // so that the stored app serves it
  await hasStatus(asha, SAVED)
  await asha.context().setOffline(true)
  await hasStatus(asha, OFFLINE)
  await typeAtEnd(asha, '')
  for (let i = 0; i < 4; i++) await asha.keyboard.press('Backspace')
  await asha.keyboard.type('six')
  await openPanel(asha)
  await commit(asha, 'Six boats')
  await hasList(asha, 'Six boats | First draft')
  await asha.waitForTimeout(500) // the browser saves a moment later
  await asha.reload()
  await hasText(asha, 'Boats: six')
  await openPanel(asha)
  await hasList(asha, 'Six boats | First draft')
  check('a commit made offline survives a reload', await listOn(asha), 'Six boats | First draft')
  await asha.context().setOffline(false)
  await hasList(owner, 'Six boats | First draft')
  await hasText(owner, 'Boats: six')

  await press(owner, 'Six boats', 'See changes')
  check('comparing shows the change and who made it', await comparison(owner), 'Boats: five (Owner)six (Asha)')
  check('looking at a change offers no restore', await owner.locator('#restore').isVisible(), false)
  await picture(owner, 'compare')
  await owner.selectOption('#compare-from', 'start')
  check('it can be compared with the empty start', await comparison(owner), 'Boats:  (Owner)six (Asha)')
  await owner.click('#compare-close')

  // Restoring: preview, then an ordinary edit for everyone, with unsaved work committed first.
  await typeAtEnd(owner, ' and a raft')
  await hasText(asha, 'Boats: six and a raft')
  await press(owner, 'First draft', 'Restore...')
  check('restoring starts with what will change', await comparison(owner), 'Boats: six (Asha) and a raft (Owner)five (Owner)')
  check('and changes nothing yet', await textIn(asha), 'Boats: six and a raft')
  await owner.click('#restore')
  await Promise.all([owner, asha].map((page) => hasText(page, 'Boats: five')))
  const after = 'Restored "First draft" | Before restoring "First draft" | Six boats | First draft'
  await Promise.all([owner, asha].map((page) => hasList(page, after)))
  check('the old text is back, and the newer text is a commit', await listOn(asha), after)
  await owner.locator('.cm-content').focus()
  await owner.keyboard.press('Control+z')
  await hasText(asha, 'Boats: six and a raft')
  check('one undo takes the whole restore back', await textIn(owner), 'Boats: six and a raft')
  await press(asha, 'First draft', 'Restore...')
  const [box, wide] = [(await asha.locator('#compare').boundingBox())!, await asha.evaluate(() => document.documentElement.scrollWidth)]
  check('the window fits a phone', box.x >= 0 && box.x + box.width <= 390 && wide <= 390, true)
  await picture(asha, 'restore-on-phone')
  await asha.click('#compare-close')
  await asha.locator('#commits').scrollIntoViewIfNeeded()
  await picture(asha, 'commits-on-phone')

  // While a clash is open, its words are locked for a restore too.
  for (const page of [owner, asha]) await hasStatus(page, SAVED)
  await asha.context().setOffline(true)
  await hasStatus(asha, OFFLINE)
  await replaceLast(asha, 'ts')
  await replaceLast(owner, 'ge')
  await hasStatus(owner, SAVED)
  await asha.context().setOffline(false)
  await Promise.all([owner, asha].map((page) => page.waitForSelector('.clash')))
  await press(owner, 'First draft', 'Restore...')
  await owner.click('#restore')
  await says(owner, 'compare-result', 'more than one version')
  await owner.click('#compare-close')
  check('no restore while a clash is open', await owner.locator('.clash').count(), 1)
  await owner.locator('.clash button.version').first().click()
  await Promise.all([owner, asha].map((page) => page.waitForSelector('.clash', { state: 'detached' })))
  await press(owner, 'Six boats', 'Restore...')
  await owner.click('#restore')
  await Promise.all([owner, asha].map((page) => hasText(page, 'Boats: six')))
  check('and it works once the owner has chosen', await textIn(asha), 'Boats: six')

  // A message is only ever text.
  await typeAtEnd(owner, '!')
  await commit(owner, '<img src=x onerror=alert(1)>')
  await asha.waitForFunction(() => document.querySelector('#commit-list .message')?.textContent?.startsWith('<img'))
  check('a message cannot add anything to the page', await asha.locator('#commit-list img').count(), 0)

  // Someone who may only read can look, but not commit or restore.
  await owner.click('#people-open')
  await owner.waitForSelector('#rules:not([hidden])')
  await owner.selectOption('#access-rule', 'view')
  await owner.click('#people-close')
  await hasStatus(asha, 'View only')
  await asha.waitForFunction(() => document.getElementById('commit-form')?.hidden)
  check('a viewer has no restore buttons', await asha.getByText('Restore...').count(), 0)
  await press(asha, 'Six boats', 'See changes')
  check('but can compare', await comparison(asha), 'Boats: five (Owner)six (Asha)')
  await asha.selectOption('#compare-from', 'now')
  check('and gets no restore from there either', await asha.locator('#restore').isVisible(), false)
} catch (error) {
  check('no errors', error, 'none')
  console.log(server.output.slice(-600))
} finally {
  await browser.close()
}
checks.finish()
