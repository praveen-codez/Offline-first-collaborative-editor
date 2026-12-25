// The built site in a real browser with a local server: live typing, a server restart and a new device.
// Uses installed Edge on Windows and Chrome elsewhere; set CHROME to use another Chromium browser.
import { chromium, type Page } from 'playwright-core'
import { Checks, LocalServer } from '../server/local.ts'

const server = new LocalServer(8803)
const checks = new Checks()
const check = checks.check.bind(checks)

const open = async (name: string, url: string): Promise<Page> => {
  const page = await (await browser.newContext()).newPage()
  page.setDefaultTimeout(15_000)
  page.on('pageerror', (e) => check(`page error for ${name}`, e.message, 'none'))
  await page.goto(url)
  await page.fill('#name', name)
  await page.click('#join button')
  await hasStatus(page, 'All changes saved')
  return page
}
const hasStatus = (page: Page, text: string) =>
  page.waitForFunction((t) => document.getElementById('status')?.textContent === t, text)
const hasText = (page: Page, text: string) =>
  page.waitForFunction((t) => (document.querySelector('.cm-content') as HTMLElement)?.innerText === t, text)
const textIn = (page: Page) => page.locator('.cm-content').innerText()

await server.start()
const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: process.platform === 'win32' ? 'msedge' : 'chrome' },
)
try {
  const asha = await open('Asha', server.site)
  const link = asha.url()
  check('the link holds the document ID', /#[0-9a-f]{32}$/.test(link), true)
  const ravi = await open('Ravi', link)

  await asha.locator('.cm-content').click()
  await asha.keyboard.type('There are 5 boats')
  await hasText(ravi, 'There are 5 boats')
  check('typing reaches the other window', await textIn(ravi), 'There are 5 boats')
  await ravi.locator('.cm-content').click()
  await ravi.keyboard.press('End')
  await ravi.keyboard.type(' today')
  await hasText(asha, 'There are 5 boats today')
  check('and back again', await textIn(asha), 'There are 5 boats today')
  await asha.keyboard.press('Control+z')
  await hasText(ravi, ' today')
  check('undo removes only own typing', await textIn(ravi), ' today')
  await asha.keyboard.press('Control+y')
  await hasText(ravi, 'There are 5 boats today')
  await hasStatus(asha, 'All changes saved')

  server.stop()
  await hasStatus(asha, 'Offline')
  await asha.keyboard.press('End')
  await asha.keyboard.type('!')
  await server.start()
  await hasText(ravi, 'There are 5 boats today!')
  check('windows reconnect after a restart', await textIn(ravi), 'There are 5 boats today!')
  await hasStatus(asha, 'All changes saved')

  // Close every window, so the text can only come from the server's storage.
  await asha.context().close()
  await ravi.context().close()
  server.stop()
  await server.start()
  const meera = await open('Meera', link)
  await hasText(meera, 'There are 5 boats today!')
  check('text survives a restart with no one connected', await textIn(meera), 'There are 5 boats today!')
} catch (error) {
  check('no errors', error, 'none')
  console.log(server.output.slice(-1500))
} finally {
  await browser.close()
}
checks.finish()
