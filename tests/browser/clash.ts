// The main story in real browsers: "5" becomes 6 on one offline device and 7 on another.
// Usage: node tests/browser/clash.ts [address of a deployed site]. Without one it starts a local server.
import type { Page } from 'playwright-core'
import { Checks, LocalServer } from '../server/local.ts'
import { appIsStored, hasStatus, hasText, join, launch, OFFLINE, SAVED, typeAtEnd } from './page.ts'

const deployed = process.argv[2]
const server = new LocalServer(8805)
const checks = new Checks()
const check = checks.check.bind(checks)
if (!deployed) await server.start()
const browser = await launch()
const clashesOn = (page: Page) => page.locator('#clash-list li').allInnerTexts().then((all) => all.join(' ; '))
try {
  const contexts = await Promise.all([1, 2, 3].map(() => browser.newContext()))
  const [ownerDevice, ashaDevice, raviDevice] = contexts as [typeof contexts[0], typeof contexts[0], typeof contexts[0]]
  const owner = await join(await ownerDevice.newPage(), 'Owner', deployed ?? server.site, check)
  await typeAtEnd(owner, 'Boats: 5')
  const asha = await join(await ashaDevice.newPage(), 'Asha', owner.url(), check)
  const ravi = await join(await raviDevice.newPage(), 'Ravi', owner.url(), check)
  for (const page of [asha, ravi]) await hasText(page, 'Boats: 5')
  await appIsStored(asha)

  // Online edits that saw each other are not a clash.
  await typeAtEnd(asha, '0')
  await hasText(ravi, 'Boats: 50')
  await ravi.keyboard.press('Control+End')
  await ravi.locator('.cm-content').focus()
  await ravi.keyboard.press('Control+End')
  await ravi.keyboard.press('Backspace')
  for (const page of [owner, asha]) await hasText(page, 'Boats: 5') // everyone must start from the same text
  await owner.waitForTimeout(400)
  check('no clash while everyone is online', await clashesOn(owner), '')

  for (const [device, page, value] of [[ashaDevice, asha, '6'], [raviDevice, ravi, '7']] as const) {
    await device.setOffline(true)
    await hasStatus(page, OFFLINE)
    await page.locator('.cm-content').focus()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('Backspace')
    await page.keyboard.type(value)
  }
  check('nothing to show before they meet', await clashesOn(asha), '')
  for (const device of [ashaDevice, raviDevice]) await device.setOffline(false)
  for (const [name, page] of [['the owner', owner], ['Asha', asha], ['Ravi', ravi]] as const) {
    await page.waitForSelector('#clash-list li')
    await hasStatus(page, SAVED)
    await page.waitForTimeout(400)
    check(`exactly one clash for ${name}`, await clashesOn(page), 'Asha: 6 | Ravi: 7')
  }
  await asha.reload()
  await asha.waitForSelector('#clash-list li')
  check('it is still there after a reload', await clashesOn(asha), 'Asha: 6 | Ravi: 7')

  // Only one device goes offline, and it keeps typing after it is back.
  const pc = await join(await (await browser.newContext()).newPage(), 'PC', deployed ?? server.site, check)
  await typeAtEnd(pc, 'Boats: 5')
  const phone = await join(await (await browser.newContext()).newPage(), 'Phone', pc.url(), check)
  await hasText(phone, 'Boats: 5')
  await hasStatus(pc, SAVED)
  await pc.context().setOffline(true)
  await hasStatus(pc, OFFLINE)
  for (const [page, value] of [[phone, '8'], [pc, '7']] as const) {
    await page.locator('.cm-content').focus()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('Backspace')
    await page.keyboard.type(value)
  }
  await hasStatus(phone, SAVED)
  await pc.context().setOffline(false)
  for (const page of [phone, pc]) await page.waitForSelector('#clash-list li')
  check('one device offline: the phone shows the clash', await clashesOn(phone), 'PC: 7 | Phone: 8')
  check('one device offline: the PC shows it too', await clashesOn(pc), 'PC: 7 | Phone: 8')
  await pc.locator('.cm-content').focus()
  await pc.keyboard.press('Control+End')
  await pc.keyboard.type(' and more', { delay: 40 })
  await phone.waitForFunction(() => (document.querySelector('.cm-content') as HTMLElement).innerText.endsWith('and more'))
  await phone.waitForTimeout(600)
  check('typing on does not close it', await phone.locator('#clash-list li').count(), 1)
  check('both devices still agree', await clashesOn(pc), await clashesOn(phone))
} catch (error) {
  check('no errors', error, 'none')
  console.log(server.output.slice(-1500))
} finally {
  await browser.close()
}
checks.finish()
