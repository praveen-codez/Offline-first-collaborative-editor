// Merge requests and Protect main in real browsers: asking, declining, reviewing, and main being read-only.
// Usage: node tests/browser/requests.ts [folder for screenshots]
import type { Page } from 'playwright-core'
import { Checks, LocalServer } from '../server/local.ts'
import { appIsStored, hasStatus, hasText, join, launch, OFFLINE, SAVED, textIn, typeAtEnd } from './page.ts'

const server = new LocalServer(8824)
const checks = new Checks()
const check = checks.check.bind(checks)
await server.start()
const browser = await launch()
const shots = process.argv[2]
const picture = async (page: Page, name: string) => void (shots && (await page.screenshot({ path: `${shots}/${name}.png` })))
const newPage = async (options = {}) => (await browser.newContext(options)).newPage()
const isOn = (page: Page, name: string) => page.waitForFunction((t) => document.getElementById('branches-open')?.textContent === `Branch: ${t}`, name)
const says = (page: Page, id: string, part: string) => page.waitForFunction(([i, t]) => document.getElementById(i!)?.textContent?.includes(t!), [id, part])
const isEditable = (page: Page, wanted: boolean) => page.waitForFunction((w) => document.querySelector('.cm-content')?.getAttribute('contenteditable') === w, String(wanted))
const noRequests = (page: Page) => page.waitForFunction(() => document.getElementById('requests')!.hidden)
async function protect(owner: Page): Promise<void> {
  await owner.click('#people-open')
  await owner.waitForSelector('#rules:not([hidden])')
  await owner.click('#protect-main')
  await owner.click('#people-close')
}
async function askToMerge(page: Page, message: string): Promise<void> {
  await page.click('#branches-open')
  await page.fill('#request-message', message)
  await page.press('#request-message', 'Enter')
  await says(page, 'branch-result', 'Sent')
  await page.click('#branches-close')
}

try {
  const owner = await join(await newPage(), 'Owner', server.site, check)
  const link = owner.url()
  await typeAtEnd(owner, 'five red boats')
  const asha = await join(await newPage({ viewport: { width: 390, height: 780 } }), 'Asha', link, check)
  const ravi = await join(await newPage(), 'Ravi', link, check)
  await Promise.all([asha, ravi].map((page) => hasText(page, 'five red boats')))
  await appIsStored(ravi)
  await ravi.reload()
  await hasStatus(ravi, SAVED)
  await ravi.context().setOffline(true) // so Ravi does not hear about the rule
  await hasStatus(ravi, OFFLINE)

  await protect(owner)
  await isEditable(asha, false)
  await says(asha, 'banner', 'Main is protected')
  check('main is read-only for an editor, who is told what to do', await asha.locator('#banner button').innerText(), 'Start a branch')
  await isEditable(owner, true)
  check('the owner can still type', await owner.locator('#banner').isVisible(), false)
  await picture(asha, 'protected-on-phone')

  // From the message straight to a branch, and a request.
  await asha.click('#banner button')
  await asha.fill('#branch-name', 'Plan B')
  await Promise.all([asha.waitForEvent('load'), asha.press('#branch-name', 'Enter')])
  await isOn(asha, 'Plan B')
  await isEditable(asha, true)
  await typeAtEnd(asha, ' today')
  await hasStatus(asha, SAVED)
  await askToMerge(asha, 'Says when <b>')
  await says(owner, 'requests', 'Asha asks to merge Plan B into main: "Says when <b>"')
  check('the owner sees the request, as plain text', await owner.locator('#requests b').count(), 0)
  await says(asha, 'requests', 'You asked to merge this branch into main')
  await picture(owner, 'request')
  await picture(asha, 'request-on-phone')

  // Declining, with a reason that is not lost when something else arrives.
  await owner.click('#requests button:has-text("Decline")')
  await owner.keyboard.type('Which ')
  const zoya = await join(await newPage(), 'Zoya', `${asha.url()}`, check)
  await isOn(zoya, 'Plan B')
  await zoya.click('#branches-open')
  await zoya.fill('#branch-name', 'Zoya’s')
  await Promise.all([zoya.waitForEvent('load'), zoya.press('#branch-name', 'Enter')])
  await isOn(zoya, 'Zoya’s')
  await hasStatus(zoya, SAVED)
  await askToMerge(zoya, 'Mine too')
  await says(owner, 'requests', 'Zoya asks to merge Zoya’s into Plan B')
  await owner.keyboard.type('day?')
  check('a half typed reason stays when another request arrives', await owner.inputValue('#requests input'), 'Which day?')
  await owner.keyboard.press('Enter')
  await says(asha, 'requests', 'Owner declined the request to merge this branch: "Which day?"')
  await owner.waitForFunction(() => document.querySelectorAll('#requests section').length === 1) // its news can come a moment later
  check('the reason reaches the branch', await owner.locator('#requests section').count(), 1)
  await zoya.click('#requests button:has-text("Withdraw")')
  await noRequests(owner)
  check('a request can be withdrawn', await owner.locator('#requests').isVisible(), false)

  // Asking again, and the merge.
  await typeAtEnd(asha, ', Monday')
  await hasStatus(asha, SAVED)
  await askToMerge(asha, 'With the day')
  await owner.click('#requests button:has-text("Review")')
  await owner.waitForSelector('#merge-changes:not([hidden])')
  check('Review shows what would change', (await owner.locator('#merge-changes').innerText()).trim(), 'five red boats today, Monday (Asha)')
  await owner.click('#merge')
  await says(owner, 'news', 'Merged.')
  await says(asha, 'banner', 'This branch is closed')
  await noRequests(owner)
  await owner.click('#news button')
  await owner.click('#branches-open')
  await owner.click('#past-requests summary')
  const past = (await owner.locator('#request-list li').allInnerTexts()).map((text) => text.replace(/\s+/g, ' '))
  check('it is in the list of past requests', past.join(' / '), 'Plan B Asha asked: "With the day" merged by Owner / Zoya’s Zoya asked: "Mine too" withdrawn by Zoya / Plan B Asha asked: "Says when <b>" declined by Owner: "Which day?"')
  await picture(owner, 'past-requests')
  await owner.click('#branches-close')

  // Ravi typed on main offline, not knowing that it is protected now.
  await typeAtEnd(ravi, ' and oars')
  await ravi.context().setOffline(false)
  await says(ravi, 'banner', 'You changed main, which is protected now')
  await says(owner, 'proposals', 'Ravi changed main without a branch')
  check('text typed offline on main waits for the owner', await textIn(owner), 'five red boats today, Monday')
  await owner.click('#proposals button:has-text("Look")')
  await owner.waitForSelector('.preview .main')
  await owner.click('.preview .main')
  await owner.waitForFunction(() => document.querySelector('.cm-content')!.textContent!.includes('oars'))
  check('and can be accepted', (await textIn(owner)).includes('today'), true)

  // Asked for from another branch: Review goes to the page of the branch it is for.
  await owner.click('#branches-open')
  await Promise.all([owner.waitForEvent('load'), owner.locator('#branch-list li', { hasText: 'Zoya’s' }).getByText('Open', { exact: true }).click()])
  await hasStatus(owner, SAVED)
  await ravi.click('#branches-open')
  await ravi.fill('#branch-name', 'Third')
  await Promise.all([ravi.waitForEvent('load'), ravi.press('#branch-name', 'Enter')])
  await isOn(ravi, 'Third')
  await hasStatus(ravi, SAVED)
  await typeAtEnd(ravi, '.')
  await hasStatus(ravi, SAVED)
  await askToMerge(ravi, 'A full stop')
  await says(owner, 'requests', 'Ravi asks to merge Third into main')
  await Promise.all([owner.waitForEvent('load'), owner.click('#requests button:has-text("Review")')])
  await isOn(owner, 'main')
  await owner.waitForSelector('#merge-part:not([hidden])')
  check('Review works from another branch', await owner.locator('#merge-title').innerText(), 'Merge Third into main')
  await owner.click('#merge-cancel')

  await protect(owner)
  const late = await join(await newPage(), 'Meera', link, check)
  await isEditable(late, true)
  check('without the rule, everyone types on main again', await late.locator('#banner').isVisible(), false)
} catch (error) {
  check('no errors', error instanceof Error ? error.stack : error, 'none')
  console.log(server.output.slice(-400))
} finally {
  await browser.close()
}
checks.finish()
