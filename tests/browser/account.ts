// Accounts in a real browser: making one, the recovery codes, a forgotten password, the Account window, usernames,
// and Google.
// Usage: node tests/browser/account.ts [folder for screenshots]
import type { Page } from 'playwright-core'
import { PASSWORD } from '../server/browser.ts'
import { StandInGoogle } from '../server/google.ts'
import { Checks, LocalServer } from '../server/local.ts'
import { hasStatus, launch, SAVED, staysUnreadable, typeAtEnd, watch } from './page.ts'

const google = new StandInGoogle(8836)
const server = new LocalServer(8835, undefined, google.settings)
const checks = new Checks()
const check = checks.check.bind(checks)
await Promise.all([google.start(), server.start()])
const browser = await launch()
const shots = process.argv[2]
const NEW_PASSWORD = 'a new battery horse'

async function newPage(name: string, address = server.site): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] })).newPage()
  watch(page, name, check)
  await page.goto(address)
  await page.waitForSelector('#join:not([hidden])')
  return page
}
/** In both themes and on a phone, as each window has its own colours and widths. */
async function look(page: Page, name: string): Promise<void> {
  for (const [size, viewport] of Object.entries({ computer: { width: 1280, height: 860 }, phone: { width: 390, height: 780 } })) {
    await page.setViewportSize(viewport)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await page.waitForFunction((want) => document.documentElement.dataset.theme === want, colorScheme)
      check(`${name}, ${size}, ${colorScheme}: all text can be read`, await staysUnreadable(page), '')
      check(`${name}, ${size}, ${colorScheme}: nothing scrolls sideways`, await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('dialog[open]')].every((one) => one.scrollWidth <= one.clientWidth + 1)), true)
      if (shots) await page.waitForTimeout(400) // colours and windows glide to their place
      if (shots) await page.screenshot({ path: `${shots}/${name}-${size}-${colorScheme}.png` })
    }
  }
  await page.setViewportSize({ width: 1280, height: 860 })
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' })
}
const says = (page: Page, where: string, part: string) =>
  page.waitForFunction(([where, part]) => document.querySelector(where!)?.textContent?.includes(part!), [where, part]).then(() => true)
const signedInAs = async (page: Page) => {
  await page.waitForSelector('#signed-in:not([hidden])')
  return page.locator('#signed-in-email').innerText()
}
async function signIn(page: Page, login: string, password: string): Promise<void> {
  await page.click('#sign-in-open')
  await page.fill('#login', login)
  await page.fill('#login-password', password)
  await page.click('#enter-form .main')
}
const openAccount = async (page: Page) => {
  await page.click('#account-open')
  await page.click('#account-settings')
  await page.waitForSelector('#account-parts:not([hidden])')
}

async function withPassword(): Promise<void> {
  const page = await newPage('Asha')
  check('a new browser may choose', await page.locator('#sign-in button').allInnerTexts().then((all) => all.join()), 'Sign in,Create account')
  await page.click('#create-open')
  check('the first field is ready', await page.evaluate(() => document.activeElement?.id), 'new-username')
  await look(page, 'create')
  await page.fill('#new-username', 'Asha')
  await page.fill('#new-email', 'asha@example.com')
  await page.fill('#new-password', 'password1234')
  await page.click('#create-form .main')
  check('a password that is guessed first is refused, with the reason', await says(page, '#create-form [role=alert]', 'one of the first that get guessed'), true)
  await page.click('#create-form .reveal')
  check('it can be shown while typing', await page.getAttribute('#new-password', 'type'), 'text')
  await page.fill('#new-password', PASSWORD)
  await page.click('#create-form .main')
  await page.waitForSelector('#first-codes li')
  const codes = await page.locator('#first-codes li').allInnerTexts()
  check('there are eight codes', codes.length, 8)
  await look(page, 'codes')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(100)
  check('the window stays until they are saved', await page.locator('#sign-in-window').evaluate((window: HTMLDialogElement) => window.open), true)
  check('and there is no way on', await page.locator('#codes-done').isDisabled(), true)
  await page.click('#first-codes .copy')
  await says(page, '#first-codes .copy', 'Copied')
  check('they can be copied', (await page.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/).filter((line) => codes.includes(line)).length, 8)
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#first-codes .download')])
  check('and saved as a file', download.suggestedFilename(), 'variorum-recovery-codes.txt')
  await page.check('#codes-saved')
  await page.click('#codes-done')
  check('then they are signed in', await signedInAs(page), 'Asha')
  await page.click('#open')
  await hasStatus(page, SAVED)
  await typeAtEnd(page, 'Hello')
  const link = page.url()

  // Another device, without the password.
  const phone = await newPage('Asha, on a phone', link)
  await signIn(phone, 'asha', 'wrong horse battery')
  check('a wrong password is explained', await says(phone, '#enter-form [role=alert]', 'That is not right'), true)
  await look(phone, 'enter')
  await phone.click('#forgot')
  check('the name typed before is kept', await phone.inputValue('#recover-login'), 'asha')
  await phone.fill('#recover-code', codes[0]!.toLowerCase().replaceAll('-', ' '))
  await phone.fill('#recover-password', NEW_PASSWORD)
  await look(phone, 'recover')
  await phone.click('#recover-form .main')
  check('a code sets a new password', await says(phone, '#enter-note', 'Your password is changed'), true)
  check('the open page of the first device is told', await says(page, '#notice-text', 'You have been signed out'), true)
  await phone.fill('#login-password', NEW_PASSWORD)
  await phone.click('#enter-form .main')
  await hasStatus(phone, SAVED)
  check('signed in, the document opens by itself', await phone.locator('.cm-content').innerText(), 'Hello')

  // The Account window
  await openAccount(phone)
  await phone.click('#account-window [data-tab=signin]')
  check('it says how many codes are left', await phone.locator('#way-codes summary span').innerText(), '7 left')
  check('and lists the devices', await phone.locator('#sessions li').count(), 1)
  await look(phone, 'account')
  await phone.click('#account-window [data-tab=signin]')
  await phone.click('#way-password summary')
  await phone.fill('#change-password', PASSWORD)
  await phone.fill('#way-password .current input', 'wrong horse battery')
  await phone.click('#way-password .main')
  check('changing the password needs the current one', await says(phone, '#way-password [role=alert]', 'That is not right'), true)
  await phone.fill('#way-password .current input', NEW_PASSWORD)
  await phone.click('#way-password .main')
  check('then it changes', await says(phone, '#way-password [role=alert]', 'Your password is changed'), true)
  await phone.click('#way-codes summary')
  await look(phone, 'account-codes')
  await phone.fill('#way-codes .current input', PASSWORD)
  await phone.click('#way-codes .main')
  await phone.waitForSelector('#way-codes li')
  check('new codes replace the old ones', await phone.locator('#way-codes summary span').innerText(), '8 left')
  await phone.click('#way-email summary')
  await phone.fill('#change-email', '')
  await phone.fill('#way-email .current input', PASSWORD)
  await phone.click('#way-email .main')
  await phone.waitForFunction(() => document.querySelector('#way-email summary span')?.textContent === 'None')
  check('the email address can be taken out', await phone.locator('#way-email summary span').innerText(), 'None')

  // A second device, which the first one signs out.
  const laptop = await newPage('Asha, on a laptop', link)
  await signIn(laptop, 'asha', PASSWORD)
  await hasStatus(laptop, SAVED)
  await phone.click('#account-close')
  await openAccount(phone)
  check('a new device is on the list', await phone.locator('#sessions li').count(), 2)
  await phone.click('#account-window [data-tab=devices]')
  await phone.click('#sessions button')
  check('and can be signed out from here', await says(laptop, '#notice-text', 'You have been signed out'), true)
  check('it is gone from the list', await phone.waitForFunction(() => document.querySelectorAll('#sessions li').length === 1).then(() => true), true)
  await phone.click('#account-window [data-tab=profile]')
  await phone.fill('#account-name', 'Asha Kumar')
  await phone.click('#profile-form .main')
  await phone.waitForFunction(() => document.getElementById('author')?.textContent === 'Asha Kumar')
  await hasStatus(phone, SAVED)
  check('a new name is used at once', await phone.locator('#author').textContent(), 'Asha Kumar')

  await openAccount(phone) // a new name started the page again
  check('the username is in the Account window', await phone.inputValue('#account-username'), 'asha')
  await phone.fill('#account-username', 'asha.k')
  await phone.fill('#profile-form .current input', 'wrong horse battery')
  await phone.click('#profile-form .main')
  check('changing the username one signs in with needs the password', await says(phone, '#profile-form [role=alert]', 'That is not right'), true)
  await phone.fill('#profile-form .current input', PASSWORD)
  await phone.click('#profile-form .main')
  check('then it changes', await says(phone, '#profile-form [role=alert]', 'sign in with the new username'), true)
  const elsewhere = await newPage('Asha, with the new username')
  await signIn(elsewhere, 'asha.k', PASSWORD)
  check('and signs in', await signedInAs(elsewhere), 'Asha Kumar')
}

/** One after the other: the stand-in signs in one person at a time. */
async function withGoogle(): Promise<void> {
  // An account that has the address of a Google account that comes later.
  const first = await newPage('Zoya')
  await first.click('#create-open')
  await first.fill('#new-username', 'zoya')
  await first.fill('#new-email', 'zoya@example.com')
  await first.fill('#new-password', PASSWORD)
  await first.click('#create-form .main')
  await first.check('#codes-saved')
  await first.click('#codes-done')
  await signedInAs(first)

  google.next = { sub: 'z', name: 'Zoya K', email: 'zoya@example.com' }
  const mine = await newPage('Zoya with Google')
  await mine.click('#sign-in-link')
  await mine.waitForSelector('#join-form')
  await mine.waitForFunction(() => document.getElementById('join-who')?.textContent?.includes('zoya'))
  check('it asks whose the older account is', await mine.locator('#join-who').innerText(), 'An account named zoya already uses zoya@example.com. Is it yours?')
  await look(mine, 'join')
  await mine.fill('#join-password', PASSWORD)
  await mine.click('#join-form .main')
  check('with its password they become one', await signedInAs(mine), 'zoya@example.com')

  const stranger = await newPage('Kabir')
  await stranger.click('#create-open')
  await stranger.fill('#new-username', 'squatter')
  await stranger.fill('#new-email', 'kabir@example.com')
  await stranger.fill('#new-password', PASSWORD)
  await stranger.click('#create-form .main')
  await stranger.check('#codes-saved')
  await stranger.click('#codes-done')
  await signedInAs(stranger)
  google.next = { sub: 'k', name: 'Kabir', email: 'kabir@example.com' }
  const kabir = await newPage('Kabir with Google')
  await kabir.click('#sign-in-link')
  await kabir.waitForSelector('#join-form')
  await kabir.click('#join-apart')
  await kabir.waitForSelector('#welcome-form:not([hidden])')
  check('"Not mine" makes a new account, which may choose a username', await kabir.inputValue('#welcome-username'), 'kabir')
  check('it cannot be closed by mistake', await kabir.locator('#sign-in-close').isVisible(), false)
  await kabir.click('#welcome-skip')
  check('"Not mine" makes an account of their own', await signedInAs(kabir), 'kabir@example.com')

  // Adding Google in the Account window, and a first password for an account that has none.
  await stranger.click('#open')
  await hasStatus(stranger, SAVED)
  google.next = { sub: 's', name: 'Omar', email: 'omar@example.com' }
  await openAccount(stranger)
  await stranger.click('#account-window [data-tab=signin]')
  await stranger.click('#way-google summary')
  await stranger.fill('#way-google .current input', PASSWORD)
  await stranger.click('#way-google .main')
  check('back from Google, the window says so', await says(stranger, '#account-note', 'Google now signs you in') && await says(stranger, '#way-google summary span', 'omar@example.com'), true)
  await kabir.click('#open')
  await hasStatus(kabir, SAVED)
  await openAccount(kabir)
  await kabir.click('#account-window [data-tab=signin]')
  await kabir.click('#way-google summary')
  await kabir.click('#way-google .main')
  check('the only way to sign in cannot be removed', await says(kabir, '#way-google [role=alert]', 'Set a password first'), true)
  await kabir.click('#way-password summary')
  check('there is no current password to ask for', await kabir.locator('#way-password .current').isVisible(), false)
  await kabir.fill('#change-username', 'kabir')
  await kabir.fill('#change-password', PASSWORD)
  await kabir.click('#way-password .main')
  await kabir.waitForSelector('#way-codes li')
  check('a first password comes with codes', await kabir.locator('#way-codes li').count(), 8)

  // Someone new comes with Google, and is asked for a username at once.
  google.next = { sub: 'n', name: 'Nila Raman', email: 'nila@example.com' }
  const nila = await newPage('Nila')
  await nila.click('#sign-in-link')
  await nila.waitForSelector('#welcome-form:not([hidden])')
  check('a new Google account is offered a username made from its name', await nila.inputValue('#welcome-username'), 'nila.raman')
  await look(nila, 'welcome')
  await nila.fill('#welcome-username', 'kabir')
  await nila.click('#welcome-form .main')
  check('a username somebody has is refused', await says(nila, '#welcome-form [role=alert]', 'That username is taken'), true)
  await nila.fill('#welcome-username', 'Nila')
  await nila.click('#welcome-form .main')
  await nila.waitForSelector('#sign-in-window', { state: 'hidden' })
  await nila.click('#open')
  await hasStatus(nila, SAVED)
  await openAccount(nila)
  check('the Account window shows it', await nila.inputValue('#account-username'), 'nila')
  check('and what it is for', await nila.locator('#account-username-hint').innerText(), 'People can invite you by it.')
  check('without a password, no password is asked to change it', await nila.locator('#profile-form .current').isVisible(), false)
  await nila.fill('#account-username', 'nila.r')
  await nila.click('#profile-form .main')
  check('it can be changed', await says(nila, '#profile-form [role=alert]', 'People can invite you by it'), true)
  check('and is the new one', await nila.inputValue('#account-username'), 'nila.r')
}

try {
  await Promise.all([withPassword(), withGoogle()])
} catch (error) {
  check('no errors', error instanceof Error ? error.stack : error, 'none')
  console.log(server.output.slice(-800))
} finally {
  await browser.close()
  google.stop()
}
checks.finish()
