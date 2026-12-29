// Working offline in a real browser: closing and reopening, reloading mid-word, a second tab, and network loss.
import { notesOf } from '../../core/doc.ts'
import { device } from '../server/device.ts'
import { Checks, LocalServer, until } from '../server/local.ts'
import { unexplained } from '../unexplained.ts'
import { appIsStored, hasStatus, hasText, join, launch, OFFLINE, SAVED, textIn, typeAtEnd, watch } from './page.ts'

const server = new LocalServer(8804)
const checks = new Checks()
const check = checks.check.bind(checks)
await server.start()
const browser = await launch()
try {
  const ashaDevice = await browser.newContext()
  const asha = await join(await ashaDevice.newPage(), 'Asha', server.site, check)
  const link = asha.url()
  await appIsStored(asha)
  const ravi = await join(await (await browser.newContext()).newPage(), 'Ravi', link, check)
  await typeAtEnd(asha, 'There are 5 boats')
  await hasText(ravi, 'There are 5 boats')
  await hasStatus(asha, SAVED)

  // No server at all: the page, the text and the name must all come from the device.
  server.stop()
  await hasStatus(asha, OFFLINE)
  await typeAtEnd(asha, ' today')
  await asha.waitForTimeout(150)
  await asha.close()
  const reopened = await ashaDevice.newPage()
  watch(reopened, 'Asha', check)
  await reopened.goto(link)
  await hasText(reopened, 'There are 5 boats today')
  check('reopened offline, the text is there', await textIn(reopened), 'There are 5 boats today')
  check('the name is remembered', await reopened.locator('#author').innerText(), 'Asha')
  await hasStatus(reopened, OFFLINE)
  await server.start()
  await hasText(ravi, 'There are 5 boats today')
  check('after reconnecting it reaches the other device', await textIn(ravi), 'There are 5 boats today')
  await hasStatus(reopened, SAVED)

  // Reload while a note is still open.
  await typeAtEnd(reopened, ' or 6')
  await reopened.waitForTimeout(100)
  const openNote = () => reopened.evaluate(() => Object.entries(localStorage).some(([k, v]) => k.startsWith('open-note:') && !!JSON.parse(v).open))
  check('a note is open before the reload', await openNote(), true)
  await reopened.reload()
  await hasText(ravi, 'There are 5 boats today or 6')
  check('text typed just before a reload is kept', await textIn(ravi), 'There are 5 boats today or 6')
  check('the note is finished after the reload', await openNote(), false)

  // The browser reports that the network has gone.
  await hasStatus(reopened, SAVED)
  await ashaDevice.setOffline(true)
  await hasStatus(reopened, OFFLINE)
  await typeAtEnd(reopened, '!')
  await reopened.waitForTimeout(700)
  check('nothing is sent while offline', await textIn(ravi), 'There are 5 boats today or 6')
  await ashaDevice.setOffline(false)
  await hasText(ravi, 'There are 5 boats today or 6!')
  await hasStatus(reopened, SAVED)

  const reader = device(server.socketUrl(link.split('#')[1]!), 'Reader')
  reader.sync.connect()
  await until('the reader to load', () => reader.status === 'saved')
  const notes = [...notesOf(reader.doc).values()]
  check('every character has a note', unexplained(reader.doc).length, 0)
  check('exactly the two offline edits are marked offline', notes.filter((n) => !n.online).length, 2)
  reader.sync.disconnect()

  await reopened.waitForTimeout(400)
  check('no false clash appears', await reopened.locator('.clash').count(), 0)

  // Tabs.
  const second = await ashaDevice.newPage()
  watch(second, 'second tab', check)
  await second.goto(link)
  await second.waitForSelector('#notice:not([hidden])')
  check('a second tab is refused', await second.locator('#notice-text').innerText(), 'Already open in another tab. Close that tab, then try again.')
  check('and shows no editor', await second.locator('.cm-content').count(), 0)
  const other = await join(await ashaDevice.newPage(), 'Meera', link.replace('#', '?device=2#'), check)
  await hasText(other, 'There are 5 boats today or 6!')
  check('?device=2 opens beside it as another person', await other.locator('#author').innerText(), 'Meera')
  await reopened.close()
  await second.click('#try-again')
  await hasText(second, 'There are 5 boats today or 6!')
  check('the tab opens once the first one closes', await second.locator('#author').innerText(), 'Asha')

  // A slow device: the page stops for two seconds just after it asked whether another tab has the document.
  await second.addInitScript(() => {
    const ask = LockManager.prototype.request
    LockManager.prototype.request = function (this: LockManager, ...all: unknown[]) {
      const answer = (ask as (...all: unknown[]) => unknown).apply(this, all)
      LockManager.prototype.request = ask
      for (const end = performance.now() + 2000; performance.now() < end; );
      return answer
    } as typeof ask
  })
  await second.reload()
  await second.waitForSelector('#app:not([hidden]), #notice:not([hidden])')
  check('a page that is slow to start is not told that another tab has the document', await second.locator('#notice').isVisible(), false)

  server.stop()
  await hasStatus(other, OFFLINE)
  await other.reload()
  await hasText(other, 'There are 5 boats today or 6!')
  check('?device=2 also reopens offline', await textIn(other), 'There are 5 boats today or 6!')
} catch (error) {
  check('no errors', error, 'none')
  console.log(server.output.slice(-1500))
} finally {
  await browser.close()
}
checks.finish()
