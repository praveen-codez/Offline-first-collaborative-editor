// Merging in real browsers: the preview, settling clashes there, changes that arrive meanwhile, and what follows.
// Usage: node tests/browser/merge.ts [folder for screenshots]
import type { Page } from 'playwright-core'
import { Checks, LocalServer } from '../server/local.ts'
import { clashesOn, hasStatus, hasText, join, launch, SAVED, textIn, typeAtEnd } from './page.ts'

const server = new LocalServer(8817)
const checks = new Checks()
const check = checks.check.bind(checks)
await server.start()
const browser = await launch()
const shots = process.argv[2]
const picture = async (page: Page, name: string) => void (shots && (await page.screenshot({ path: `${shots}/${name}.png` })))
const newPage = async (options = {}) => (await browser.newContext(options)).newPage()
const isOn = (page: Page, name: string) => page.waitForFunction((t) => document.getElementById('branches-open')?.textContent === `Branch: ${t}`, name)
const row = (page: Page, name: string) => page.locator('#branch-list li', { has: page.getByText(name, { exact: true }) })
const says = (page: Page, id: string, part: string) => page.waitForFunction(([i, t]) => document.getElementById(i!)?.textContent?.includes(t!), [id, part])
async function startBranch(page: Page, name: string): Promise<void> {
  await page.click('#branches-open')
  await page.fill('#branch-name', name)
  await Promise.all([page.waitForEvent('load'), page.press('#branch-name', 'Enter')])
  await isOn(page, name)
  await hasStatus(page, SAVED)
}
async function goTo(page: Page, name: string): Promise<void> {
  await page.click('#branches-open')
  await Promise.all([page.waitForEvent('load'), row(page, name).getByText('Open', { exact: true }).click()])
  await isOn(page, name)
  await hasStatus(page, SAVED)
}
async function replaceFirstWord(page: Page, letters: number, word: string): Promise<void> {
  await page.locator('#editor .cm-content').focus()
  await page.keyboard.press('Control+Home')
  for (let i = 0; i < letters; i++) await page.keyboard.press('Delete')
  await page.keyboard.type(word)
  await hasStatus(page, SAVED)
}
const changes = async (page: Page) => (await page.locator('#merge-changes').innerText()).trim()

try {
  const owner = await join(await newPage(), 'Owner', server.site, check)
  const link = owner.url()
  await typeAtEnd(owner, 'five red boats')
  const [asha, ravi] = [await join(await newPage(), 'Asha', link, check), await join(await newPage(), 'Ravi', link, check)]
  await Promise.all([asha, ravi].map((page) => hasText(page, 'five red boats')))

  await startBranch(asha, 'Plan B')
  await replaceFirstWord(asha, 4, 'six')
  await typeAtEnd(asha, ' today')
  await hasStatus(asha, SAVED)
  await replaceFirstWord(owner, 4, 'seven')
  await asha.click('#branches-open')
  check('an editor cannot merge, and is told who can', `${await asha.locator('#merge-into').isVisible()} ${await asha.locator('#merge-note').innerText()}`, 'false The owner and co-owners can merge this branch.')
  await asha.click('#branches-close')

  // The preview: settle first, while main stays as it is.
  await owner.click('#branches-open')
  await row(owner, 'Plan B').getByText('Merge...').click()
  await owner.waitForSelector('#merge-clashes .clash')
  check('the same word on both sides has to be settled first', `${await clashesOn(owner)} / ${await owner.locator('#merge').isDisabled()}`, 'Asha: six | Owner: seven / true')
  await picture(owner, 'merge-clash')
  await owner.click('#merge-clashes .version:has-text("six")')
  await owner.waitForSelector('#merge-changes:not([hidden])')
  check('then it shows what will change', await changes(owner), 'seven (Owner)six (Owner) red boats today (Asha)')
  await owner.waitForTimeout(600)
  check('and main has not changed', `${await textIn(ravi)} ${await ravi.locator('.clash').count()}`, 'seven red boats 0')
  await ravi.locator('.cm-content').focus()
  await ravi.keyboard.press('Control+Home')
  for (let i = 0; i < 'seven red'.length; i++) await ravi.keyboard.press('ArrowRight')
  await ravi.keyboard.type('dish')
  await says(owner, 'merge-changes', 'reddish')
  check('what others type on main meanwhile is brought in', await changes(owner), 'seven (Owner)six (Owner) reddish boats today (Asha)')
  await picture(owner, 'merge-changes')

  // The branch changed while the owner was looking.
  await typeAtEnd(asha, ' soon')
  await hasStatus(asha, SAVED)
  await asha.waitForTimeout(500)
  await owner.click('#merge')
  await says(owner, 'merge-result', 'Somebody changed Plan B just now')
  await says(owner, 'merge-changes', 'soon')
  check('a branch that changed has to be looked at again', `${(await changes(owner)).includes('today soon')} ${await textIn(ravi)}`, 'true seven reddish boats')
  await owner.click('#merge')
  await says(owner, 'news', 'Merged.')
  await ravi.waitForFunction(() => (document.querySelector('.cm-content') as HTMLElement).innerText.startsWith('six reddish boats'))
  const merged = await textIn(ravi)
  check('the merge arrives on main with nothing left to settle', `${merged} ${await ravi.locator('.clash').count()}`, 'six reddish boats today soon 0')
  check('the page says how to go back', /restore "Before merging Plan B"/.test(await owner.locator('#news').innerText()), true)
  await says(asha, 'banner', 'This branch is closed')
  check('the branch is closed', await asha.locator('.cm-content').getAttribute('contenteditable'), 'false')
  check('the window is gone, as everything is said on the page', await owner.locator('#merge-window').isVisible(), false)
  await owner.click('#news button')

  // It is a commit, and can be taken back.
  await owner.click('#commits > summary')
  await owner.waitForSelector('#commit-list .merge')
  const list = await owner.locator('#commit-list .message').allInnerTexts()
  check('it is a commit, after one for each side', `${list[0]} / ${list.slice(1).sort().join(' / ')}`, 'Merged Plan B / Before merging Plan B / Plan B, as it was merged')
  check('the graph has a line for each branch, and names them', `${await owner.locator('#commit-graph path').evaluateAll((all) => all.map((line) => line.getAttribute('class')).sort().join())} / ${(await owner.locator('#graph-legend li').allInnerTexts()).join()}`, 'lane-0,lane-main / main,Plan B')
  await owner.waitForFunction(() => document.querySelector('#commits')!.getAnimations({ subtree: true }).every(({ playState }) => playState === 'finished')) // the panel swings open
  const [dot, item] = [await owner.locator('#commit-graph circle.merge').boundingBox(), await owner.locator('#commit-list li.merge').boundingBox()]
  check('its dots stand beside their commits', dot!.x + dot!.width <= item!.x && dot!.y > item!.y && dot!.y + dot!.height < item!.y + item!.height, true)
  if (shots) await owner.locator('#commits').screenshot({ path: `${shots}/graph.png` })
  await owner.locator('#commit-list li', { hasText: 'Merged Plan B' }).getByText('See changes').click()
  check('comparing it shows what it brought to main', (await owner.locator('#compare-text').innerText()).includes('six'), true)
  await owner.click('#compare-close')
  await owner.locator('#commit-list li', { hasText: 'Before merging' }).getByText('Restore...').click()
  await owner.click('#restore')
  await hasText(ravi, 'seven reddish boats')
  check('main can go back to before it', await textIn(ravi), 'seven reddish boats')

  // From the branch itself, on a phone, keeping the branch open.
  const phone = await newPage({ viewport: { width: 390, height: 780 } })
  const boss = await join(phone, 'Boss', server.site, check)
  await typeAtEnd(boss, 'one two')
  await hasStatus(boss, SAVED)
  await startBranch(boss, 'Draft')
  await typeAtEnd(boss, ' three')
  await boss.click('#branches-open')
  await boss.waitForSelector('#merge-into:not([hidden])')
  await Promise.all([boss.waitForEvent('load'), boss.click('#merge-into')])
  await isOn(boss, 'main')
  await boss.waitForSelector('#merge-changes:not([hidden])')
  check('merging from the branch opens main with the preview', await changes(boss), 'one two three (Boss)')
  const box = (await boss.locator('#merge-window').boundingBox())!
  check('the window fits a phone', box.x >= 0 && box.x + box.width <= 390, true)
  await picture(boss, 'merge-on-phone')
  await boss.click('#merge-close-branch')
  await boss.click('#merge')
  await says(boss, 'news', 'Merged.')
  await boss.waitForTimeout(400)
  check('the message stays, without the Merge button', `${(await boss.locator('#news').innerText()).slice(0, 7)} ${await boss.locator('#merge').isVisible()}`, 'Merged. false')
  await boss.click('#news button')
  await hasText(boss, 'one two three')
  await boss.click('#branches-open')
  check('the branch can stay open', await row(boss, 'Draft').isVisible(), true)
  await row(boss, 'Draft').getByText('Merge...').click()
  await says(boss, 'merge-state', 'is in main already')
  check('merging again has nothing to do', await boss.locator('#merge').isVisible(), false)
  await boss.click('#merge-cancel')
  await boss.reload()
  await hasStatus(boss, SAVED)
  await boss.waitForTimeout(500)
  check('and a reload does not start it again', `${await boss.locator('#merge-window').isVisible()} ${await textIn(boss)}`, 'false one two three')

  // Closing the window leaves everything as it was.
  await goTo(boss, 'Draft')
  await typeAtEnd(boss, ' four')
  await hasStatus(boss, SAVED)
  await goTo(boss, 'main')
  await boss.click('#branches-open')
  await row(boss, 'Draft').getByText('Merge...').click()
  await boss.waitForSelector('#merge-changes:not([hidden])')
  await boss.click('#merge-cancel')
  await boss.waitForTimeout(600)
  check('closing the window merges nothing', await textIn(boss), 'one two three')
} catch (error) {
  check('no errors', error instanceof Error ? error.stack : error, 'none')
  console.log(server.output.slice(-600))
} finally {
  await browser.close()
}
checks.finish()
