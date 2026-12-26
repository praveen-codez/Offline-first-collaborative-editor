// The demo page in a real browser: ten people, the "nothing lost" check, settling, typing in it, and offline use.
// Usage: node tests/browser/demo.ts [address of a deployed site]. Without one it starts a local server.
import type { Page } from 'playwright-core'
import { Checks, LocalServer } from '../server/local.ts'
import { appIsStored, launch, watch } from './page.ts'

const deployed = process.argv[2]
const server = new LocalServer(8808)
const checks = new Checks()
const check = checks.check.bind(checks)
if (!deployed) await server.start()
const site = deployed ?? server.site
const browser = await launch()
/** The text of each window, without the clash boxes' buttons mattering: every window shows the same versions. */
const texts = (page: Page) => page.locator('.person .cm-content').evaluateAll((all) => all.map((one) => {
  const copy = one.cloneNode(true) as HTMLElement
  for (const extra of copy.querySelectorAll('.own, .waiting')) extra.remove()
  return copy.textContent
}))
const verdict = async (page: Page) => {
  await page.waitForSelector('#result:not([hidden])', { timeout: 40_000 })
  return page.locator('#verdict').innerText()
}
try {
  const page = await browser.newPage()
  watch(page, 'Visitor', check)
  await page.goto(site)
  await page.click('a[href="/demo"]')
  await page.waitForSelector('.person')
  check('ten people', await page.locator('.person').count(), 10)

  await page.click('#play')
  await page.waitForSelector('.person.is-offline')
  check('the run finds nothing lost', await verdict(page), 'Nothing was lost')
  console.log('     ', await page.locator('#proof').innerText())
  await page.waitForTimeout(500)
  check('all ten windows show the same', new Set(await texts(page)).size, 1)
  console.log('     ', await page.locator('#clash-count').innerText())
  const clashes = await page.locator('.person:first-child .clash').count()
  check('there is something for the owner to settle', clashes > 0, true)
  check('only the owner has buttons', await page.locator('.person:not(:first-child) .clash button').count(), 0)

  await page.locator('.person:first-child .clash .version').first().click()
  await page.waitForFunction((n) => document.querySelectorAll('.person:last-child .clash').length < n, clashes)
  check('a pick by hand reaches the others', await page.locator('.person:last-child .clash').count() < clashes, true)
  await page.click('#settle')
  check('nothing is lost after settling', await verdict(page), 'Nothing was lost')
  await page.waitForFunction(() => !document.querySelector('.clash'))
  check('and no clash is left', await page.locator('#clash-count').innerText(), 'No clashes.')

  // The visitor types in one window while that person is offline.
  const third = page.locator('.person').nth(2)
  await third.locator('input[role=switch]').uncheck()
  await third.locator('.cm-content').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type(' typed by hand')
  await page.waitForTimeout(700)
  check('offline typing stays in that window', (await texts(page)).filter((text) => text?.includes('typed by hand')).length, 1)
  await page.click('#verify')
  check('and arrives when back online', await verdict(page), 'Nothing was lost')
  check('in every window', (await texts(page)).filter((text) => text?.includes('typed by hand')).length, 10)
  await page.click('#history > summary')
  await page.waitForSelector('#history li')
  check('the history shows it', (await page.locator('#history').innerText()).includes('typed by hand'), true)

  await page.goto(site)
  await appIsStored(page)
  await page.context().setOffline(true)
  await page.goto(`${site}demo`)
  await page.waitForSelector('.person')
  check('the demo opens with no internet', await page.locator('.person').count(), 10)
} catch (error) {
  check('no errors', error, 'none')
  console.log(server.output.slice(-600))
} finally {
  await browser.close()
}
checks.finish()
