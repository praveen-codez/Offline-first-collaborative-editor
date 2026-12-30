// Settling clashes in real browsers: who may pick, locked words, matching edits, and the owner key backup.
// Usage: node tests/browser/pick.ts [address of a deployed site]. Without one it starts a local server.
import { readFile } from 'node:fs/promises'
import type { Page } from 'playwright-core'
import { printNotes } from '../server/device.ts'
import { Checks, LocalServer } from '../server/local.ts'
import { clashesOn, hasStatus, hasText, join, signUp, launch, OFFLINE, replaceLast, SAVED, textIn, typeAtEnd } from './page.ts'

const deployed = process.argv[2]
const server = new LocalServer(8807)
const checks = new Checks()
const check = checks.check.bind(checks)
if (!deployed) await server.start()
const browser = await launch()
const newPage = async () => (await browser.newContext()).newPage()

try {
  const owner = await join(await newPage(), 'Owner', deployed ?? server.site, check)
  const link = owner.url()
  await typeAtEnd(owner, 'Boats: 5')
  const asha = await join(await newPage(), 'Asha', link, check)
  const ravi = await join(await newPage(), 'Ravi', link, check)
  const everyone = [owner, asha, ravi]
  const allHave = (text: string) => Promise.all(everyone.map((page) => hasText(page, text)))
  const allSaved = () => Promise.all(everyone.map((page) => hasStatus(page, SAVED)))
  /** Asha and Ravi each change the last character while offline, then come back. */
  const disagree = async (first: string, second: string) => {
    await allSaved()
    for (const page of [asha, ravi]) await page.context().setOffline(true)
    for (const page of [asha, ravi]) await hasStatus(page, OFFLINE)
    await replaceLast(asha, first)
    await replaceLast(ravi, second)
    for (const page of [asha, ravi]) await page.context().setOffline(false)
  }
  const allClash = () => Promise.all(everyone.map((page) => page.waitForSelector('.clash')))
  const noClash = () => Promise.all(everyone.map((page) => page.waitForSelector('.clash', { state: 'detached' })))
  await allHave('Boats: 5')
  check('only the creator is the owner', String(await Promise.all(everyone.map((p) => p.locator('#owner').isVisible()))), 'true,false,false')

  await disagree('6', '7')
  await allClash()
  check('the owner sees both versions', await clashesOn(owner), 'Asha: 6 | Ravi: 7')
  check('everyone is told who the owner is', await asha.locator('#guest-text').innerText(), 'Owner: Owner. Only the owner and co-owners can settle clashes.')
  check('buttons for the owner only', String(await Promise.all(everyone.map((p) => p.locator('.clash button').count()))), '3,0,0')
  check('others are told to wait', await asha.locator('.clash .waiting').innerText(), 'Waiting for the owner')

  // The clashed word is locked; the rest of the document is not.
  await allSaved()
  await typeAtEnd(asha, '')
  for (let i = 0; i < 3; i++) await asha.keyboard.press('Backspace')
  await asha.waitForTimeout(800)
  check('the clashed word cannot be deleted', await clashesOn(ravi), 'Asha: 6 | Ravi: 7')
  await typeAtEnd(asha, ' here')
  await asha.keyboard.press('Control+Home')
  await asha.keyboard.type('My ')
  await ravi.waitForFunction(() => /^My B[^]*here$/.test((document.querySelector('.cm-content') as HTMLElement).innerText.trim()))
  await ravi.waitForTimeout(600)
  check('text around it can be typed, and stays out of it', await clashesOn(ravi), 'Asha: 6 | Ravi: 7')

  await owner.click('.clash .version:has-text("7")')
  await noClash()
  await Promise.all(everyone.map((page) => page.waitForFunction(() => /^My B[^]*here$/.test((document.querySelector('.cm-content') as HTMLElement).innerText.trim()))))
  const before = await textIn(asha)
  check('the pick closes it everywhere', String(await Promise.all(everyone.map(textIn))), [before, before, before].join())
  check('with the picked version', /7 here$/.test(before) && !/6/.test(before), true)
  console.log('      text is now', JSON.stringify(before))

  // The version that was not picked stays in everyone's history.
  const newest = async (page: Page) => {
    await page.click('#history > summary')
    await page.waitForSelector('#history .settled')
    return (await page.locator('#history .settled').first().innerText()).replace(/\s+/g, ' ')
  }
  const story = await newest(asha)
  check('history names the owner and the choice', /^Owner settled a clash Chose 7 Replaced /.test(story), true)
  check('and keeps the version not picked', story.includes('6 (Asha)'), true)
  check('and is the same for everyone', await newest(ravi), story)

  // A pick is not part of undo, and undo must not reach past it to what the owner typed before.
  await owner.locator('.cm-content').focus()
  await owner.keyboard.press('Control+z')
  await owner.waitForTimeout(800)
  check('undo right after a pick changes nothing', String(await Promise.all(everyone.map(textIn))), [before, before, before].join())
  await typeAtEnd(owner, ' more')
  await hasText(asha, `${before} more`)
  await owner.keyboard.press('Control+z')
  await allHave(before)
  check('what is typed after a pick can still be undone', await textIn(asha), before)

  // Another version arrives while the owner is typing an answer.
  await allSaved()
  for (const page of [asha, ravi]) await page.context().setOffline(true)
  for (const page of [asha, ravi]) await hasStatus(page, OFFLINE)
  await replaceLast(owner, 'P')
  await replaceLast(asha, 'Q')
  await replaceLast(ravi, 'R')
  await hasStatus(owner, SAVED)
  await ravi.context().setOffline(false)
  await owner.waitForSelector('.clash')
  await owner.click('.clash input')
  await owner.keyboard.type('half an ans')
  await owner.keyboard.press('ArrowLeft')
  await asha.context().setOffline(false)
  await owner.waitForFunction(() => document.querySelectorAll('.clash .version').length === 3)
  check('a half typed answer stays when another version arrives', await owner.inputValue('.clash input'), 'half an ans')
  await owner.keyboard.press('End')
  await owner.keyboard.type('wer')
  check('and typing goes on in the same place', await owner.inputValue('.clash input'), 'half an answer')
  if ((await owner.inputValue('.clash input')) !== 'half an answer') await owner.fill('.clash input', 'half an answer')
  await owner.press('.clash input', 'Enter')
  await noClash()
  await ravi.waitForFunction(() => (document.querySelector('.cm-content') as HTMLElement).innerText.includes('half an answer'))
  check('the answer settles all three versions', (await textIn(asha)).endsWith('half an answer'), true)

  await disagree('X', 'Y')
  await allClash()
  await owner.fill('.clash input', 'their own words')
  await owner.waitForTimeout(400)
  await owner.press('.clash input', 'Enter')
  await noClash()
  await ravi.waitForFunction(() => (document.querySelector('.cm-content') as HTMLElement).innerText.includes('their own words'))
  check('the owner can type another version', (await textIn(asha)).endsWith('their own words'), true)

  // Both people make the same change while the owner is away.
  await allSaved()
  await owner.context().setOffline(true)
  await hasStatus(owner, OFFLINE)
  await disagreeWithoutOwner('s2', 's2')
  await Promise.all([asha, ravi].map((page) => page.waitForSelector('.agreed')))
  check('the same change is not a clash', (await clashesOn(asha)) + (await clashesOn(ravi)), '')
  check('and is shown once', (await textIn(ravi)).endsWith('their own words2'), true)
  await owner.context().setOffline(false)
  await Promise.all([asha, ravi].map((page) => page.waitForSelector('.agreed', { state: 'detached' })))
  check('the owner page removes the extra copy', String(await Promise.all(everyone.map(async (p) => (await textIn(p)).endsWith('their own words2')))), 'true,true,true')

  // A backup, a wrong file, then the right one on another device.
  const [download] = await Promise.all([owner.waitForEvent('download'), owner.click('#back-up')])
  const backup = await readFile((await download.path())!)
  await owner.waitForFunction(() => document.getElementById('spare')?.hidden)
  const upload = async (page: Page, body: Buffer) => {
    await page.click('#claim summary')
    await page.setInputFiles('#key-file', { name: 'key.json', mimeType: 'application/json', buffer: body })
  }
  await upload(asha, Buffer.from(backup.toString().replace(/"docId.*/, '').replace(/"pub": "..../, '"pub": "AAAA')))
  await asha.waitForFunction(() => !!document.getElementById('claim-result')?.textContent)
  check('a wrong key file is refused', await asha.locator('#owner').isVisible(), false)
  const phone = await join(await newPage(), 'Owner', link, check)
  await upload(phone, backup)
  await phone.waitForSelector('#owner:not([hidden])')
  await hasStatus(phone, SAVED)
  everyone.push(phone)
  await disagree('A', 'B')
  await allClash()
  await phone.click('.clash .version:has-text("A")')
  await noClash()
  check('the restored key can pick on another device', (await textIn(ravi)).endsWith('wordsA'), true)

  // Two owner devices are online now: matching edits must still end as one copy.
  await allSaved()
  const once = `${(await textIn(ravi)).slice(0, -1)}same`
  await disagree('same', 'same')
  const settled = async () => {
    const texts = await Promise.all(everyone.map(textIn))
    const open = await Promise.all(everyone.map((page) => page.locator('.agreed, .clash').count()))
    return texts.every((text) => text === once) && open.every((n) => n === 0)
  }
  // Each device looks right for a moment before the other edit reaches it, so it must stay right for 3 seconds.
  const began = Date.now()
  let since = 0
  while (Date.now() - began < 40_000 && !(since && Date.now() - since > 3000)) {
    if (!(await settled())) since = 0
    else since ||= Date.now()
    await ravi.waitForTimeout(100)
  }
  console.log('      settled after', since - began, 'ms')
  const fine = !!since && (await settled())
  check('two owner devices still leave one copy', fine, true)
  if (!fine) {
    console.log('      wanted', JSON.stringify(once))
    for (const page of everyone) {
      const state = await page.evaluate(() => [document.getElementById('status')?.textContent, document.querySelectorAll('.agreed').length, document.querySelectorAll('.clash').length])
      console.log('     ', JSON.stringify(await textIn(page)), JSON.stringify(state))
    }
    await printNotes(deployed ? `${deployed.replace(/^http/, 'ws')}ws/${link.split('#')[1]}` : server.socketUrl(link.split('#')[1]!))
  }
  await owner.reload()
  await owner.waitForSelector('#owner:not([hidden])')
  check('the owner is still the owner after a reload', await owner.locator('#owner').isVisible(), true)

  const praveen = await join(await newPage(), 'Praveen', deployed ?? server.site, check)
  await typeAtEnd(praveen, 'Bankai Zangetsu boats')
  const ichigo = await join(await newPage(), 'Ichigo', praveen.url(), check)
  await hasText(ichigo, 'Bankai Zangetsu boats')
  const goOffline = async () => {
    await Promise.all([praveen, ichigo].map((page) => hasStatus(page, SAVED)))
    await ichigo.context().setOffline(true)
    await hasStatus(ichigo, OFFLINE)
  }
  const erase = async (page: Page, count: number) => {
    await typeAtEnd(page, '')
    for (let i = 0; i < count; i++) await page.keyboard.press('Backspace')
  }
  // One deletes a word and the other shortens it, so nothing is left in the text to delete.
  await goOffline()
  await erase(ichigo, 'boats'.length)
  await erase(praveen, 1)
  await ichigo.context().setOffline(false)
  await Promise.all([praveen, ichigo].map((page) => page.waitForSelector('.clash')))
  check('deleting against shortening shows both', await clashesOn(praveen), 'Ichigo: (deleted) | Praveen: boat')
  await praveen.click('.clash .version:has-text("(deleted)")')
  await Promise.all([praveen, ichigo].map((page) => page.waitForSelector('.clash', { state: 'detached' })))
  check('and "(deleted)" can be picked', (await textIn(ichigo)).trim(), 'Bankai Zangetsu')

  // The copied link opens the same document.
  await praveen.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await praveen.click('#copy-link')
  await praveen.waitForFunction(() => document.getElementById('copy-link')?.textContent === 'Link copied')
  check('Copy link copies the full link', await praveen.evaluate(() => navigator.clipboard.readText()), praveen.url())

  // Typing with pauses is sent in parts, but is still one version.
  await goOffline()
  await erase(ichigo, 'Zangetsu '.length)
  await ichigo.keyboard.type('Minazukiii')
  await erase(praveen, 'Zangetsu '.length)
  for (const part of ['Hakka no ', 'to', 'game']) {
    await praveen.keyboard.type(part)
    await praveen.waitForTimeout(700)
  }
  await ichigo.context().setOffline(false)
  await Promise.all([praveen, ichigo].map((page) => page.waitForSelector('.clash')))
  check('a phrase typed with pauses is one version', await clashesOn(praveen), 'Ichigo: Minazukiii | Praveen: Hakka no togame')
  check('on the other device too', await clashesOn(ichigo), 'Ichigo: Minazukiii | Praveen: Hakka no togame')
  await praveen.click('.clash .version:has-text("Hakka")')
  await Promise.all([praveen, ichigo].map((page) => hasText(page, 'Bankai Hakka no togame')))

  // An old document has no owner. Opening it must say so, and offer a way out.
  const oldLink = `${deployed ?? server.site}#${'0123456789abcdef'.repeat(2).split('').sort(() => Math.random() - 0.5).join('')}`
  const old = await join(await newPage(), 'Praveen', oldLink, check)
  await old.waitForFunction(() => document.getElementById('guest-text')?.textContent?.startsWith('No owner found'))
  check('a document without an owner says so', await old.locator('#owner').isVisible(), false)
  await signUp(old, oldLink) // a guest could not make one
  await old.click('#account-open')
  await old.click('#new-document')
  await old.click('#open')
  await old.waitForSelector('#owner:not([hidden])')
  check('New document leads to one you own', old.url() !== oldLink && (await textIn(old)).trim() === '', true)

  async function disagreeWithoutOwner(first: string, second: string) {
    for (const page of [asha, ravi]) await page.context().setOffline(true)
    for (const page of [asha, ravi]) await hasStatus(page, OFFLINE)
    await replaceLast(asha, first)
    await replaceLast(ravi, second)
    for (const page of [asha, ravi]) await page.context().setOffline(false)
  }
} catch (error) {
  check('no errors', error, 'none')
  console.log(server.output.slice(-600))
} finally {
  await browser.close()
}
checks.finish()
