// A short check of the public site: live typing, then an offline edit and reopening with no network.
// Usage: node tests/browser/deployed.ts https://<address>/
import { Checks } from '../server/local.ts'
import { appIsStored, hasStatus, hasText, join, launch, OFFLINE, SAVED, textIn, typeAtEnd, watch } from './page.ts'

const site = process.argv[2]
if (!site) throw new Error('Give the address of the site')
const checks = new Checks()
const check = checks.check.bind(checks)
const browser = await launch()
try {
  const ashaDevice = await browser.newContext()
  const asha = await join(await ashaDevice.newPage(), 'Asha', site, check)
  const link = asha.url()
  const ravi = await join(await (await browser.newContext()).newPage(), 'Ravi', link, check)
  await typeAtEnd(asha, 'There are 5 boats')
  const sent = Date.now()
  await hasText(ravi, 'There are 5 boats')
  check('typing reaches the other window', await textIn(ravi), 'There are 5 boats')
  console.log(`     ${Date.now() - sent} ms after the last key, including the 400 ms pause`)

  await appIsStored(asha)
  await ashaDevice.setOffline(true)
  await hasStatus(asha, OFFLINE)
  await typeAtEnd(asha, ' today')
  await asha.waitForTimeout(150)
  await asha.close()
  const reopened = await ashaDevice.newPage()
  watch(reopened, 'Asha', check)
  await reopened.goto(link)
  await hasText(reopened, 'There are 5 boats today')
  check('it reopens with no network', await textIn(reopened), 'There are 5 boats today')
  await ashaDevice.setOffline(false)
  await hasText(ravi, 'There are 5 boats today')
  await hasStatus(reopened, SAVED)
  check('and syncs when the network is back', await textIn(ravi), 'There are 5 boats today')
} catch (error) {
  check('no errors', error, 'none')
} finally {
  await browser.close()
}
checks.finish()
