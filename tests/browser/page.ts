// Shared steps for the browser tests.
// Uses installed Edge on Windows and Chrome elsewhere; set CHROME to use another Chromium browser.
import { chromium, type Browser, type Page } from 'playwright-core'

export const SAVED = 'All changes saved'
export const OFFLINE = 'Offline, saved on this device'

export const launch = (): Promise<Browser> =>
  chromium.launch(
    process.env.CHROME
      ? { executablePath: process.env.CHROME }
      : { channel: process.platform === 'win32' ? 'msedge' : 'chrome' },
  )

type Check = (name: string, got: unknown, want: unknown) => void

/** Opens a page as a new person and waits until it is connected. */
export async function join(page: Page, name: string, url: string, check: Check): Promise<Page> {
  watch(page, name, check)
  await page.goto(url)
  await page.fill('#name', name)
  await page.click('#join button')
  await hasStatus(page, SAVED)
  return page
}
export function watch(page: Page, name: string, check: Check): void {
  page.setDefaultTimeout(15_000)
  page.on('crash', () => check(`${name}'s tab`, 'crashed', 'open'))
  page.on('response', (r) => r.status() >= 400 && console.log('     ', r.status(), r.url())) // explains a page that never starts
  page.on('pageerror', (e) => check(`page error for ${name}`, e.message, 'none'))
}
export const hasStatus = (page: Page, text: string) =>
  page.waitForFunction((t) => document.getElementById('status')?.textContent === t, text)
export const hasText = (page: Page, text: string) =>
  page.waitForFunction((t) => (document.querySelector('.cm-content') as HTMLElement)?.innerText === t, text)
export const textIn = (page: Page) => page.locator('.cm-content').innerText()
export async function typeAtEnd(page: Page, text: string): Promise<void> {
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.type(text)
}
/** Every open clash on the page, as "Asha: 6 | Ravi: 7". */
export const clashesOn = async (page: Page): Promise<string> => {
  const boxes = await page.locator('.clash').all()
  const read = boxes.map(async (box) => (await box.locator('.version').allInnerTexts()).join(' | '))
  return (await Promise.all(read)).join(' ; ')
}
/** Goes to the end of the text, deletes one character and types. */
export async function replaceLast(page: Page, text: string): Promise<void> {
  await typeAtEnd(page, '')
  await page.keyboard.press('Backspace')
  await page.keyboard.type(text)
}
/** Waits until the app itself is stored, so that it can open with no internet. */
export const appIsStored = (page: Page) => page.evaluate(async () => void (await navigator.serviceWorker.ready))
