// The writing check in real browsers, with the real engine: nothing runs until asked, corrections are ordinary edits,
// clashes are left alone, it works without internet, and small or data-saving devices fetch nothing unasked.
import type { BrowserContext, Page } from 'playwright-core'
import { Checks, LocalServer } from '../server/local.ts'
import { appIsStored, clashesOn, hasStatus, hasText, join, launch, OFFLINE, SAVED, textIn, typeAtEnd, watch } from './page.ts'

const server = new LocalServer(8840)
const checks = new Checks()
const check = checks.check.bind(checks)
await server.start()
const browser = await launch()

const label = (page: Page) => page.locator('#writing').innerText()
const says = (page: Page, text: string) => page.waitForFunction((t) => document.getElementById('writing')?.textContent === t, text)
const marked = async (page: Page) => (await page.locator('.wrong-spelling, .wrong-grammar').allTextContents()).join()
const marks = (page: Page, text: string) =>
  page.waitForFunction((t) => [...document.querySelectorAll('.wrong-spelling, .wrong-grammar')].map((mark) => mark.textContent).join() === t, text, { timeout: 5000 }).catch(() => {})
const engines = (page: Page) => page.evaluate(async () => (await (await caches.open('writing-engine')).keys()).length)
const fetched = async (page: Page) => {
  for (let tries = 0; tries < 300 && (await engines(page)) !== 1; tries++) await page.waitForTimeout(200)
}
const startOver = async (page: Page, text: string) => {
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+a')
  await page.keyboard.type(text)
}

try {
  const ashaDevice = await browser.newContext()
  const asha = await join(await ashaDevice.newPage(), 'Asha', server.site, check)
  const link = asha.url()
  const ravi = await join(await (await browser.newContext()).newPage(), 'Ravi', link, check)

  await typeAtEnd(asha, 'I will recieve teh parcel')
  await asha.waitForTimeout(800)
  check('nothing runs before it is asked for', `${await label(asha)} ${asha.workers().length} ${await marked(asha)}`, 'Check writing 0 ')
  await fetched(asha)
  check('the engine is fetched in the background', await engines(asha), 1)

  const pressed = Date.now()
  await asha.click('#writing')
  await says(asha, '2 to check')
  console.log(`      engine started and checked in ${Date.now() - pressed} ms`)
  check('both mistakes are marked', await marked(asha), 'recieve,teh')
  check("the browser's own checker steps back", await asha.locator('.cm-content').getAttribute('spellcheck'), 'false')

  await asha.locator('.cm-content').focus()
  await asha.keyboard.press('Control+Home')
  await asha.keyboard.press('F7')
  await asha.locator('.writing-card').waitFor()
  check('F7 opens the card and gives it the keyboard', await asha.evaluate(() => document.activeElement?.textContent), 'receive')
  await asha.keyboard.press('Escape')
  check('Escape closes it and returns to the text', `${await asha.locator('.writing-card').count()} ${await asha.evaluate(() => document.activeElement?.classList.contains('cm-content'))}`, '0 true')

  await asha.click('.wrong-spelling >> text=recieve')
  await asha.click('.writing-card button >> text="receive"')
  await hasText(ravi, 'I will receive teh parcel')
  check('a click corrects it, for everyone', await textIn(ravi), 'I will receive teh parcel')
  await says(asha, '1 to check')
  await asha.locator('.cm-content').focus()
  await asha.keyboard.press('Control+z')
  await hasText(ravi, 'I will recieve teh parcel')
  check('undo takes back only the correction', await textIn(asha), 'I will recieve teh parcel')

  await startOver(asha, 'kal jayenge now')
  await says(asha, '2 to check')
  await asha.click('.wrong-spelling >> text=jayenge')
  await asha.click('.writing-card >> text=Add to dictionary')
  await says(asha, '1 to check')
  await asha.click('.wrong-spelling >> text=kal')
  await asha.click('.writing-card >> text=Ignore')
  await says(asha, 'Nothing to check')
  await asha.reload()
  await hasStatus(asha, SAVED)
  await says(asha, '1 to check')
  check('after a reload it is still on, the added word is kept and the ignored one is back', await marked(asha), 'kal')

  await startOver(asha, 'The names Asha and Ravi are fine. Kishore is not here yet, see https://example.com/teh today')
  await marks(asha, 'Kishore')
  check('names of people here and addresses are not marked', await marked(asha), 'Kishore')

  // A clash beside a mistake: the half typed answer must survive marks coming and going.
  await startOver(asha, 'teh 5')
  await hasText(ravi, 'teh 5')
  await hasStatus(asha, SAVED)
  await appIsStored(asha)
  for (const [page, value] of [[asha, '6'], [ravi, '7']] as const) {
    await page.context().setOffline(true)
    await hasStatus(page, OFFLINE)
    await page.locator('.cm-content').focus()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('Backspace')
    await page.keyboard.type(value)
  }
  for (const page of [asha, ravi]) await page.context().setOffline(false)
  for (const page of [asha, ravi]) await page.waitForSelector('.clash')
  await asha.fill('.clash input', 'half')
  await says(asha, '1 to check')
  await ravi.locator('.cm-content').focus()
  await ravi.keyboard.press('Control+End')
  await ravi.keyboard.type('\nwe recieve it')
  await says(asha, '2 to check')
  check('a half typed answer stays while marks change', await asha.locator('.clash input').inputValue(), 'half')
  check('and the clash is untouched', await clashesOn(asha), 'Asha: 6 | Ravi: 7')
  await asha.click('.clash .version >> text=Ravi')
  await asha.waitForFunction(() => !document.querySelector('.clash'))

  // Two people offline accept the same correction: one word, and nothing to choose.
  await startOver(asha, 'We recieve it')
  await hasText(ravi, 'We recieve it')
  await ravi.click('#writing')
  for (const page of [asha, ravi]) await says(page, '1 to check')
  await hasStatus(asha, SAVED)
  for (const page of [asha, ravi]) {
    await page.context().setOffline(true)
    await hasStatus(page, OFFLINE)
    await page.click('.wrong-spelling >> text=recieve')
    await page.click('.writing-card button >> text="receive"')
  }
  for (const page of [asha, ravi]) await page.context().setOffline(false)
  for (const page of [asha, ravi]) await hasText(page, 'We receive it')
  await asha.waitForTimeout(1000)
  check('the same correction twice gives one word', `${await textIn(asha)} / ${await textIn(ravi)} / ${await clashesOn(asha)}`, 'We receive it / We receive it / ')

  await ravi.click('#writing')
  for (let tries = 0; ravi.workers().length && tries < 20; tries++) await ravi.waitForTimeout(100)
  console.log('      workers left:', ravi.workers().map((worker) => worker.url()))
  check('switching off ends the engine and gives the browser its checker back', `${ravi.workers().length} ${await ravi.locator('.cm-content').getAttribute('spellcheck')} ${await label(ravi)}`, '0 true Check writing')

  // Fetched in the background once, it starts for the first time with no internet.
  const offline = await (await browser.newContext()).newPage()
  await join(offline, 'Meena', link, check)
  await fetched(offline)
  await offline.context().setOffline(true)
  await hasStatus(offline, OFFLINE)
  await offline.click('#writing')
  await startOver(offline, 'teh end')
  await says(offline, '1 to check')
  check('the first press works without internet', await marked(offline), 'teh')
  await offline.context().close()

  // Pressed before it has arrived, with no internet: it says so, and fetches it when the connection is back.
  const early = await browser.newContext({ viewport: { width: 400, height: 800 } }) // which fetches nothing unasked
  const late = await join(await early.newPage(), 'Noor', link, check)
  await appIsStored(late)
  await early.setOffline(true)
  await hasStatus(late, OFFLINE)
  await late.click('#writing')
  await says(late, 'Checker needs internet once')
  await early.setOffline(false)
  await late.waitForFunction(() => /to check|Nothing to check/.test(document.getElementById('writing')!.textContent!), undefined, { timeout: 60_000 })
  check('without the engine it asks for internet once, then starts by itself', await engines(late), 1)
  await early.close()

  // A connection can be up and still fail, and the browser says nothing when it gets better.
  const shaky = await browser.newContext({ viewport: { width: 400, height: 800 } })
  await shaky.addInitScript(() => {
    const real = window.fetch.bind(window)
    let failed = false
    window.fetch = (input, init) => {
      if (failed || !String(input).includes('harper_wasm')) return real(input, init)
      failed = true
      return Promise.reject(new TypeError('Failed to fetch'))
    }
  })
  const unlucky = await join(await shaky.newPage(), 'Omar', link, check)
  await appIsStored(unlucky)
  await unlucky.click('#writing')
  await says(unlucky, 'Could not get the checker')
  await unlucky.waitForFunction(() => /to check|Nothing to check/.test(document.getElementById('writing')!.textContent!), undefined, { timeout: 30_000 })
  check('a download that failed while online is tried again by itself', await engines(unlucky), 1)
  await shaky.close()

  for (const [who, prepare] of [
    ['a small screen', () => browser.newContext({ viewport: { width: 400, height: 800 } })],
    ['data saver', async () => {
      const context = await browser.newContext()
      await context.addInitScript(() => Object.defineProperty(navigator, 'connection', { get: () => ({ saveData: true }) }))
      return context
    }],
  ] as [string, () => Promise<BrowserContext>][]) {
    const page = await (await prepare()).newPage()
    watch(page, who, check)
    await join(page, 'Zoya', link, check)
    await appIsStored(page)
    await page.waitForTimeout(3000)
    check(`${who} fetches nothing unasked`, await engines(page), 0)
    await page.context().close()
  }

  await asha.click('#people-open')
  await asha.selectOption('#access-rule', 'view')
  await asha.waitForTimeout(500)
  await asha.click('#people-close')
  const viewer = await join(await (await browser.newContext()).newPage(), 'Jaya', link, check).catch(() => null)
  if (viewer) check('someone who may only read has no button', await viewer.locator('#writing').isVisible(), false)
} catch (error) {
  check('no errors', error, 'none')
}
await browser.close()
server.stop()
checks.finish()
