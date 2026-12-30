// Review: the owner sees what others changed, keeps or undoes it, and people hear what became of their words.
// Usage: node tests/browser/review.ts [folder for screenshots]
import type { Page } from 'playwright-core'
import { Checks, LocalServer } from '../server/local.ts'
import { clashesOn, hasStatus, hasText, join, launch, OFFLINE, SAVED, textIn, typeAtEnd } from './page.ts'

const server = new LocalServer(8831)
const checks = new Checks()
const check = checks.check.bind(checks)
const shots = process.argv[2]
const browser = await launch()
const newPage = async () => (await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' })).newPage()
const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` })
}

/** Puts the cursor before some words of a line and selects them. */
async function select(page: Page, words: string): Promise<void> {
  // Letters somebody else has yet to send are drawn in the text, but are not in it.
  await page.waitForTimeout(300)
  await page.waitForFunction(() => !document.querySelector('.leaving') && ![...document.querySelectorAll('.arriving')].some((letters) => letters.textContent))
  const at = (await textIn(page)).indexOf(words)
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+Home')
  for (let i = 0; i < at; i++) await page.keyboard.press('ArrowRight')
  for (let i = 0; i < words.length; i++) await page.keyboard.press('Shift+ArrowRight')
}
const replace = async (page: Page, words: string, by: string) => {
  await select(page, words)
  if (by) await page.keyboard.type(by)
  else await page.keyboard.press('Backspace')
}
async function addAfter(page: Page, words: string, more: string): Promise<void> {
  await select(page, words)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.type(more)
}
/** What the list says, as "Asha: -red +blue". */
const listed = (page: Page) =>
  page.locator('#review-list section').evaluateAll((people) =>
    people.map((person) => {
      const changes = [...person.querySelectorAll('.change')].map((change) => [...change.querySelectorAll('ins, del')].map((part) => (part.tagName === 'INS' ? '+' : '-') + part.textContent).join(' '))
      return `${person.querySelector('h3')!.textContent}: ${changes.join(' / ')}`
    }).join(' ; '),
  )
const waiting = (page: Page, count: number) =>
  page.waitForFunction((n) => {
    const button = document.getElementById('review-open')!
    return n ? !button.hidden && button.textContent === `Review ${n}` : button.hidden
  }, count)
const news = (page: Page) => page.locator('#news p').allInnerTexts()

try {
  await server.start()
  const owner = await join(await newPage(), 'Praveen', server.site, check)
  const START = 'Trip to the lake\nBring four red boats\nMeet at noon\nPack some food'
  await typeAtEnd(owner, START)
  await hasStatus(owner, SAVED)
  const asha = await join(await newPage(), 'Asha', owner.url(), check)
  const ravi = await join(await newPage(), 'Ravi', owner.url(), check)
  const all = [owner, asha, ravi]
  const allHave = (text: string) => Promise.all(all.map((page) => hasText(page, text)))
  await allHave(START)
  check('nothing to review yet', await owner.locator('#review-open').isVisible(), false)

  // The two views
  check('each page says who you are', (await Promise.all(all.map((page) => page.locator('#role').innerText()))).join(), 'Owner,Editor,Editor')
  check('only the owner can review', String(await Promise.all(all.map((page) => page.locator('#review').isVisible()))), 'true,false,false')

  // Online edits never clash, so without this the owner would not notice a missing line.
  await replace(asha, 'red', 'blue')
  await replace(asha, 'Pack some food', '')
  await addAfter(ravi, 'noon', ' sharp')
  const CHANGED = 'Trip to the lake\nBring four blue boats\nMeet at noon sharp\n'
  await allHave(CHANGED)
  await waiting(owner, 3)
  check('no marks in the text until the owner reviews', await textIn(owner), CHANGED)
  await owner.click('#review-open')
  await owner.waitForSelector('.was-removed')
  check('the list names each person', await listed(owner), 'Asha: -red +blue / -Pack some food ; Ravi: + sharp')
  check('it says how much there is', (await owner.locator('#review-sum').innerText()).replace(/\s+/g, ' ').trim(), '3 changes by 2 people')
  check('and what kind each one is, and where', (await owner.locator('#review-list .about').allInnerTexts()).map((text) => text.replace(/\s+/g, ' ')).join(), 'Replaced line 2,Removed line 4,Added line 3')
  check('added words are marked in the text', (await owner.locator('.was-added').allInnerTexts()).map((text) => text.trim()).join(), 'blue,sharp')
  check('and removed ones are there again, struck through', (await owner.locator('.was-removed').allInnerTexts()).join(), 'red,Pack some food')
  check('with their names', String(await owner.locator('.changed-by').evaluateAll((tags) => tags.map((tag) => (tag as HTMLElement).dataset.name))), 'Asha,Ravi,Asha')
  check('others see none of it', await asha.locator('.was-added, .was-removed').count(), 0)
  await owner.waitForTimeout(600)
  await shot(owner, 'review-light')
  await owner.emulateMedia({ colorScheme: 'dark' })
  await owner.waitForTimeout(900)
  await shot(owner, 'review-dark')
  await shot(asha, 'review-editor')
  await owner.emulateMedia({ colorScheme: 'light' })

  // Undo
  await owner.locator('#review-list li', { hasText: 'Pack some food' }).locator('.undo').click()
  await owner.click('#review > summary')
  const BACK = `${CHANGED}Pack some food`
  await allHave(BACK)
  await waiting(owner, 2)
  await asha.waitForSelector('#news p')
  check('whoever removed it is told', (await news(asha)).join(), 'Praveen put back Pack some food, which you had removed.')
  check('nobody else is', await ravi.locator('#news p').count(), 0)
  await shot(asha, 'review-news')
  await asha.click('#news button')
  check('the message can be closed', await asha.locator('#news p').count(), 0)

  // Undoing one of two parts of the same change is not possible: "red" comes back and "blue" goes.
  await owner.click('#review-open')
  await owner.locator('#review-list li', { hasText: 'blue' }).locator('.undo').click()
  await waiting(owner, 1)
  await hasText(asha, BACK.replace('blue', 'red'))
  await asha.waitForSelector('#news p')
  check('a replaced word is put back as it was', (await news(asha)).join(), 'Praveen undid your change. blue is red again.')
  await owner.locator('.cm-content').focus()
  await owner.keyboard.press('Control+z')
  await hasText(asha, BACK)
  check('an undo can be undone', await owner.locator('#review-open').innerText(), 'Review 1')

  // Keep, with the keyboard, and a reload
  await replace(ravi, 'Trip', 'Journey')
  await waiting(owner, 2)
  await owner.locator('#review-list li .keep').first().focus()
  await owner.keyboard.press('Enter')
  await waiting(owner, 1)
  check('the focus goes on to the next change', await owner.evaluate(() => document.activeElement?.className), 'keep')
  await owner.reload()
  await hasStatus(owner, SAVED)
  await waiting(owner, 1)
  await owner.click('#review-open')
  await owner.locator('#review-list li .keep').first().click()
  await waiting(owner, 0)
  check('nothing is left', await owner.locator('#review-note').innerText(), 'Nothing new. What others add or remove from now on shows up here.')
  await owner.reload()
  await hasStatus(owner, SAVED)
  await owner.waitForTimeout(600)
  check('and stays so after a reload', await owner.locator('#review-open').isVisible(), false)

  // The history can be narrowed down
  await owner.click('#history > summary')
  await owner.waitForSelector('#history-list .edit')
  const names = async () => [...new Set(await owner.locator('#history-list .edit .who strong').allTextContents())].sort().join()
  check('the history has everyone in it', await names(), 'Asha,Praveen,Ravi')
  await owner.click('.people-of-edits [title="Ravi"]')
  await owner.waitForFunction(() => document.querySelectorAll('#history-list .edit').length < 4)
  check('or one person', await names(), 'Ravi')
  await owner.click('.kinds-of-edit button:has-text("Settled")')
  await owner.waitForSelector('#history-list .nothing')
  check('and says when nothing is left', await owner.locator('#history-list').innerText(), 'No edit is like that.')
  await owner.click('#history > summary')

  // While the owner is away
  const away = owner.url()
  await owner.goto('about:blank')
  await replace(asha, 'four', 'five')
  await hasStatus(asha, SAVED)
  await owner.goto(away)
  await waiting(owner, 1)
  await owner.click('#review-open')
  await owner.waitForSelector('#review-list section')
  check('what happened meanwhile is there', await listed(owner), 'Asha: -four +five')

  // A clash belongs to its cards, which also say what stood there before.
  const before = await textIn(asha)
  for (const page of [asha, ravi]) await page.context().setOffline(true)
  for (const page of [asha, ravi]) await hasStatus(page, OFFLINE)
  await typeAtEnd(asha, ' and water')
  await typeAtEnd(ravi, ' for two days')
  for (const page of [asha, ravi]) await page.context().setOffline(false)
  await Promise.all(all.map((page) => page.waitForSelector('.clash')))
  await hasStatus(asha, SAVED)
  await owner.waitForTimeout(500)
  console.log('     ', JSON.stringify(before), await clashesOn(owner))
  check('the cards are not in the list as well', await listed(owner), 'Asha: -four +five')
  check('only the owner sees what it was', String(await Promise.all(all.map((page) => page.locator('.clash .was').count()))), `${(await owner.locator('.clash .was').count()) || 0},0,0`)
  await shot(owner, 'review-clash')
  await owner.fill('.clash input', 'half')
  await owner.locator('#review-list li .keep').first().click()
  await waiting(owner, 0)
  check('a half typed answer outlives a review', await owner.inputValue('.clash input'), 'half')
  await owner.fill('.clash input', '')
  await owner.click('.clash .version:has-text("Asha")')
  await Promise.all(all.map((page) => page.waitForSelector('.clash', { state: 'detached' })))
  await asha.waitForFunction(() => document.getElementById('news')!.textContent!.includes('chose'))
  await ravi.waitForFunction(() => document.getElementById('news')!.textContent!.includes('chose'))
  check('one hears that their version was chosen', (await news(asha)).at(-1)!.startsWith('Praveen chose your version'), true)
  check('the other what was chosen instead', /Praveen chose .* where you had written/.test((await news(ravi)).at(-1)!), true)
  console.log('     ', (await news(ravi)).at(-1))
  await owner.waitForTimeout(500)
  check('and it is not for review again', await owner.locator('#review-open').isVisible(), false)
  await shot(ravi, 'review-chosen')

  // A word that clashes, in the middle of others
  for (const page of [asha, ravi]) await page.context().setOffline(true)
  for (const page of [asha, ravi]) await hasStatus(page, OFFLINE)
  await replace(asha, 'Meet at noon sharp\n', '')
  await addAfter(ravi, 'noon', ' on Friday')
  for (const page of [asha, ravi]) await page.context().setOffline(false)
  await owner.waitForSelector('.clash .was')
  check('a removed line clashes with words added to it', await clashesOn(owner), 'Asha: (deleted) | Ravi: Meet at noon on Friday sharp\n')
  check('and the card shows the line as it was', await owner.locator('.clash .was del').textContent(), 'Meet at noon sharp\n')
  check('with the new words marked', (await owner.locator('.clash .version ins').allTextContents()).map((text) => text.trim()).join(), 'on Friday')
  await shot(owner, 'review-line')

  // On a phone
  await addAfter(ravi, 'lake', ' house')
  await owner.locator('#review-list', { hasText: 'house' }).waitFor()
  await owner.setViewportSize({ width: 390, height: 780 })
  await owner.waitForTimeout(400)
  check('a phone has room for it', await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await shot(owner, 'review-phone')
  await owner.locator('#review > summary').click()
  await owner.waitForTimeout(500)
  await shot(owner, 'review-phone-closed')
  check('nothing in them is cut off', await owner.locator('.folders > details > summary').evaluateAll((all) => all.every((one) => one.scrollWidth <= one.clientWidth)), true)
  check('all three folders fit at the bottom', await owner.locator('.folders > details').evaluateAll((folders) => new Set(folders.map((one) => Math.round(one.getBoundingClientRect().top))).size), 1)
} finally {
  await browser.close()
  server.stop()
}
checks.finish()
