// The map of the branches, the quick ways between them, what the owner decides there, and the two movements:
// from one branch to another, and merging.
// Usage: node tests/browser/map.ts [folder for screenshots]
import type { Page } from 'playwright-core'
import { Checks, LocalServer } from '../server/local.ts'
import { hasStatus, hasText, join, launch, SAVED, staysUnreadable, textIn, typeAtEnd } from './page.ts'

const server = new LocalServer(8832)
const checks = new Checks()
const check = checks.check.bind(checks)
await server.start()
const browser = await launch()
const shots = process.argv[2]
const picture = async (page: Page, name: string) => void (shots && (await page.screenshot({ path: `${shots}/${name}.png` })))
const newPage = async (options = {}) => (await browser.newContext({ viewport: { width: 1280, height: 800 }, ...options })).newPage()
const isOn = async (page: Page, name: string) => {
  await page.waitForFunction((t) => document.getElementById('branches-open')?.textContent === `Branch: ${t}`, name)
  await hasStatus(page, SAVED)
}
const row = (page: Page, name: string) => page.locator('#branch-list > li', { has: page.getByText(name, { exact: true }) })
const openMap = (page: Page) => page.click('#branches-open')
async function start(page: Page, name: string): Promise<void> {
  await openMap(page)
  await page.fill('#branch-name', name)
  await Promise.all([page.waitForEvent('load'), page.press('#branch-name', 'Enter')])
  await isOn(page, name)
}
/** Remembers which of these elements were ever on the page, as they are gone again before a test could look. */
const watchFor = (page: Page, ...looks: string[]) =>
  page.evaluate((looks) => {
    const seen = ((window as any).seen = new Set<string>())
    new MutationObserver(() => looks.forEach((look) => document.querySelector(look) && (seen.add(look), sessionStorage.setItem('seen', [...seen].join())))).observe(document.body, { childList: true })
  }, looks)
const seen = (page: Page) => page.evaluate(() => { const all = sessionStorage.getItem('seen') ?? ''; sessionStorage.removeItem('seen'); return all })
/** Nothing of a movement is left, and the page can be used. */
const isClean = (page: Page) => page.waitForFunction(() => !document.querySelector('.trip, .soak, .merge-line')).then(() => true)
/** Each line has to end where the name on its card is. Says which one does not. */
const astray = (page: Page) =>
  page.evaluate(() => {
    const lines = [...document.querySelectorAll<SVGGElement>('#branch-map .line')].reverse() // main is drawn last
    const cards = [...document.querySelectorAll<HTMLElement>('#branch-list > li')]
    if (lines.length !== cards.length) return `${lines.length} lines for ${cards.length} cards`
    return cards.filter((card, i) => {
      const path = lines[i]!.querySelector<SVGPathElement>('.track')!
      const end = path.getPointAtLength(path.getTotalLength())
      const from = path.ownerSVGElement!.getBoundingClientRect()
      const name = card.querySelector('.about')!.getBoundingClientRect()
      return Math.abs(from.top + end.y - (name.top + name.height / 2)) > 1.5 || Math.abs(from.left + end.x - card.getBoundingClientRect().left) > 5
    }).map((card) => card.querySelector('strong')!.textContent).join()
  })
/** The cards have stopped moving. */
const still = (page: Page) => page.waitForFunction(() => document.querySelector('#branch-list')!.getAnimations({ subtree: true }).every(({ playState }) => playState === 'finished'))

try {
  const owner = await join(await newPage(), 'Owner', server.site, check)
  const link = owner.url()
  await typeAtEnd(owner, 'Trip to the lake\nfive red boats')
  await hasStatus(owner, SAVED)
  const [asha, ravi] = await Promise.all(['Asha', 'Ravi'].map(async (name) => join(await newPage(), name, link, check)))
  await hasText(asha!, 'Trip to the lake\nfive red boats')

  // The way there
  await watchFor(asha!, '.trip .trip-sheet .ribbon')
  await start(asha!, 'Plan B')
  check('a new branch is a copy that is taken off the page', await seen(asha!), '.trip .trip-sheet .ribbon')
  check('which leaves nothing behind', await isClean(asha!), true)
  await typeAtEnd(asha!, '\na green boat')
  check('and the page can be typed on at once', await textIn(asha!), 'Trip to the lake\nfive red boats\na green boat')
  await hasStatus(asha!, SAVED)
  await start(asha!, 'Cheaper plan')
  await start(ravi!, 'Songs')

  // The map
  await openMap(owner)
  await owner.waitForFunction(() => document.querySelectorAll('#branch-list .faces').length === 3)
  await still(owner)
  check('it lists each branch below the one it came from', (await owner.locator('#branch-list strong').allInnerTexts()).join(' | '), 'main | Songs | Plan B | Cheaper plan')
  check('and sums them up', await owner.locator('#branch-summary').innerText(), '4 open branches, 2 people on other branches')
  check('each line ends at its card', await astray(owner), '')
  check('people are on the branch they are on', `${await row(owner, 'Cheaper plan').locator('.said').textContent()} / ${await row(owner, 'Songs').locator('.said').textContent()} / ${await row(owner, 'Plan B').locator('.said').count()}`, 'Here now: Asha / Here now: Ravi / 0')
  await picture(owner, 'map')

  // Looking inside without going there
  await row(owner, 'Plan B').getByText('Look inside').click()
  await owner.waitForSelector('.inside .wrote')
  check('a look inside shows its text', await owner.locator('.inside .small-page').innerText().then((text) => text.includes('a green boat')), true)
  check('and who wrote there', (await owner.locator('.inside .share').innerText()).replace(/\s+/g, ' '), 'Asha 1 edit')
  check('without leaving this one', await owner.locator('#branches-open').innerText(), 'Branch: main')
  await owner.mouse.move(5, 5) // a card under the pointer steps aside
  await still(owner)
  check('the lines follow the cards', await astray(owner), '')
  for (const colorScheme of ['light', 'dark'] as const) {
    await owner.emulateMedia({ colorScheme })
    await owner.waitForFunction((want) => document.documentElement.dataset.theme === want, colorScheme)
    check(`${colorScheme}: all text can be read`, await staysUnreadable(owner), '')
    await picture(owner, `map-inside-${colorScheme}`)
  }
  await owner.emulateMedia({ colorScheme: 'light' })
  await row(owner, 'Plan B').getByText('Look inside').click()
  check('a second click closes it', await owner.locator('.inside').count(), 0)

  // What the owner decides
  await row(owner, 'Songs').getByText('Rename').click()
  await owner.keyboard.press('Escape')
  check('Escape closes the field and not the window', `${await owner.locator('#branch-list form').count()} ${await owner.locator('#branches-window').evaluate((window: HTMLDialogElement) => window.open)}`, '0 true')
  await row(owner, 'Songs').getByText('Rename').click()
  await owner.keyboard.type('Songs for the evening')
  await owner.keyboard.press('Enter')
  await isOn(ravi!, 'Songs for the evening')
  await row(owner, 'Songs for the evening').waitFor()
  check('a new name is there for everyone, and nobody has to go anywhere', await textIn(ravi!), 'Trip to the lake\nfive red boats')
  await openMap(ravi!)
  check('others cannot rename a branch or set rules', `${await row(ravi!, 'Plan B').getByText('Rename').count()} ${await ravi!.locator('#branch-rules').isVisible()}`, '0 false')
  check('but can start one', await ravi!.locator('#new-branch').isVisible(), true)
  await owner.locator('#owners-branch').check()
  await ravi!.waitForFunction(() => document.getElementById('new-branch')!.hidden)
  check('until the owner says otherwise', await owner.locator('#new-branch').isVisible(), true)
  await owner.locator('#owners-branch').uncheck()
  await ravi!.waitForFunction(() => !document.getElementById('new-branch')!.hidden)
  await ravi!.click('#branches-close')
  await owner.click('#branches-close')

  // The menu, the quickest way
  await owner.click('#menu-Branch')
  check('the menu has each branch, and who is there', (await owner.locator('.menu:popover-open button').allInnerTexts()).slice(2).map((entry) => entry.replace(/\s+/g, ' ').trim()).join(' | '), 'Go to main | Go to Songs for the evening Ravi | Go to Plan B | Go to Cheaper plan Asha')
  await watchFor(owner, '.trip .trip-sheet .ribbon')
  await Promise.all([owner.waitForEvent('load'), owner.click('.menu:popover-open button:has-text("Go to Plan B")')])
  await isOn(owner, 'Plan B')
  check('one click goes there', await textIn(owner), 'Trip to the lake\nfive red boats\na green boat')
  check('with the page sliding in', `${await seen(owner)} ${await isClean(owner)}`, '.trip .trip-sheet .ribbon true')

  // Merging
  await Promise.all([owner.waitForEvent('load'), (async () => { await owner.click('#menu-Branch'); await owner.click('.menu:popover-open button:has-text("Go to main")') })()])
  await isOn(owner, 'main')
  const merge = async (name: string) => {
    await openMap(owner)
    await row(owner, name).getByText('Merge...').click()
    await owner.waitForSelector('#merge-changes:not([hidden])')
    await watchFor(owner, '.soak .trip-sheet')
    await owner.click('#merge')
    await owner.waitForFunction(() => document.getElementById('news')?.textContent?.startsWith('Merged'))
  }
  await merge('Plan B')
  check('merging shows the lines going into the page', await seen(owner), '.soak .trip-sheet')
  check('in the place of the window, not after it', await owner.locator('#merge-window').isVisible(), false)
  check('while the text is there already', await textIn(owner), 'Trip to the lake\nfive red boats\na green boat')
  check('and then it is gone', await isClean(owner), true)
  await owner.waitForFunction(() => !document.querySelector('.wet'))
  check('the ink dries', await staysUnreadable(owner), '')
  await owner.click('#news button')

  // From the branch: its sheet is carried to main, and the window opens where it lies.
  await start(owner, 'Carried')
  await typeAtEnd(owner, '\na lamp')
  await hasStatus(owner, SAVED)
  await openMap(owner)
  await watchFor(owner, '.trip .carried')
  await Promise.all([owner.waitForEvent('load'), owner.click('#merge-into')])
  check('merging from the branch carries its page along', await seen(owner), '.trip .carried')
  const lies = await owner.evaluate(() => document.querySelector('.trip > .carried')?.getBoundingClientRect().left)
  await owner.waitForSelector('#merge-changes:not([hidden])')
  await owner.waitForFunction(() => !document.querySelector('.trip'))
  const opened = (await owner.locator('#merge-window').boundingBox())!.x
  check('and the window opens in its place', lies !== undefined && Math.abs(lies - opened) < 3, true)
  await owner.click('#merge-cancel')
  check('closing it leaves nothing behind', await isClean(owner), true)

  // Without movement
  await owner.emulateMedia({ reducedMotion: 'reduce' })
  await watchFor(owner, '.trip', '.soak')
  await start(owner, 'Quiet')
  check('without movement a branch simply opens', await seen(owner), '')
  await owner.emulateMedia({ reducedMotion: 'no-preference' })

  // A phone, with more branches than fit
  for (const name of ['One', 'Two', 'Three with quite a long name to read']) await start(ravi!, name)
  await ravi!.setViewportSize({ width: 390, height: 780 })
  await openMap(ravi!)
  await still(ravi!)
  check('on a phone the lines end at the cards too', await astray(ravi!), '')
  check('and nothing is cut off', await ravi!.locator('#branches-window').evaluate((window) => [window, ...window.querySelectorAll('.parts, #branch-list > li')].every((part) => part.scrollWidth <= part.clientWidth + 1)), true)
  await picture(ravi!, 'map-on-phone')
  await ravi!.fill('#branch-find', 'QUI')
  check('a branch can be found by a part of its name', (await ravi!.locator('#branch-list > li:visible strong').allInnerTexts()).join(), 'Quiet,Three with quite a long name to read')
  await ravi!.fill('#branch-find', 'quiet')
  await Promise.all([ravi!.waitForEvent('load'), ravi!.press('#branch-find', 'Enter')])
  await isOn(ravi!, 'Quiet')
  check('and Enter goes there', await isClean(ravi!), true)
  check('beside the name of the branch nothing in the bar overlaps', await ravi!.evaluate(() => {
    const boxes = ['#title', '#status', '#branches-open', '#people-open', '#copy-link', '#account-open'].map((part) => document.querySelector(part)!.getBoundingClientRect())
    return boxes.some((a, i) => boxes.slice(i + 1).some((b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1))
  }), false)
} catch (error) {
  check('no errors', error instanceof Error ? error.stack : error, 'none')
  console.log(server.output.slice(-600))
} finally {
  await browser.close()
}
checks.finish()
