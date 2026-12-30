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

/**
 * Opens a page as a new person and waits until it is connected. With a link to a document they are a guest. With only
 * the site they get an account and make a document, and let everybody edit it: most tests are not about who may.
 */
export async function join(page: Page, name: string, url: string, check: Check): Promise<Page> {
  watch(page, name, check)
  const makes = !new URL(url).hash
  if (makes) await signUp(page, url)
  await page.goto(url)
  await page.fill('#name', name)
  await page.click('#open')
  await hasStatus(page, SAVED)
  if (makes) await openToAll(page)
  return page
}
/** An account of its own for this browser, without the window for it, which account.ts tests. */
export async function signUp(page: Page, site: string): Promise<void> {
  const { origin } = new URL(site)
  const username = `test-${Math.random().toString(36).slice(2, 12)}`
  const answer = await page.context().request.post(`${origin}/api/sign-up`, { data: { username, password: 'correct horse battery' }, headers: { origin } })
  if (!answer.ok()) throw new Error(`No account: ${await answer.text()}`)
}
/** The owner lets everybody with the link edit, also guests. */
export async function openToAll(owner: Page): Promise<void> {
  await owner.click('#people-open')
  await owner.selectOption('#access-rule', 'edit')
  await owner.check('#access-guests')
  await owner.waitForFunction(() => document.getElementById('rules-note')?.textContent?.includes('new guest')) // the server has it
  await owner.click('#people-close')
}
export function watch(page: Page, name: string, check: Check): void {
  page.setDefaultTimeout(15_000)
  page.on('crash', () => check(`${name}'s tab`, 'crashed', 'open'))
  page.on('response', (r) => r.status() >= 400 && console.log('     ', r.status(), r.url())) // explains a page that never starts
  page.on('pageerror', (e) => check(`page error for ${name}`, e.message, 'none'))
}
export const hasStatus = (page: Page, text: string) =>
  page.waitForFunction((t) => document.getElementById('status')?.textContent === t, text)
/** The page has received this text. Letters someone else is still typing do not count. */
export const hasText = (page: Page, text: string) =>
  page.waitForFunction((t) => {
    if ([...document.querySelectorAll('.arriving')].some((letters) => letters.textContent) || document.querySelector('.leaving')) return false
    const lines = [...document.querySelectorAll<HTMLElement>('.cm-content .cm-line')]
    return lines.map((line) => line.innerText.replace(/\n$/, '')).join('\n') === t
  }, text)
/** Line by line, as the editor puts an extra break after a cursor at the end of a line. */
export const textIn = async (page: Page) =>
  (await page.locator('.cm-content .cm-line').allInnerTexts()).map((line) => line.replace(/\n$/, '')).join('\n')
export async function typeAtEnd(page: Page, text: string): Promise<void> {
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.type(text)
}
/** Every open clash on the page, as "Asha: 6 | Ravi: 7". */
export const clashesOn = async (page: Page): Promise<string> => {
  const boxes = await page.locator('.clash').all()
  const read = boxes.map(async (box) => (await box.locator('.version').allTextContents()).join(' | '))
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

/** Every visible piece of text whose colours are too close, as it is really drawn. */
const unreadable = (page: Page) =>
  page.evaluate(() => {
    const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const rgb = (colour: string, under: number[]) => {
      pen.globalCompositeOperation = 'copy'
      pen.fillStyle = `rgb(${under.join(' ')})`
      pen.fillRect(0, 0, 1, 1)
      pen.globalCompositeOperation = 'source-over'
      pen.fillStyle = colour
      pen.fillRect(0, 0, 1, 1)
      return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3)
    }
    const backOf = (element: Element | null): number[] => (element ? rgb(getComputedStyle(element).backgroundColor, backOf(element.parentElement)) : [255, 255, 255])
    const brightness = (colour: number[]) => {
      const [r, g, b] = colour.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    const found: string[] = []
    for (const element of document.querySelectorAll('body *')) {
      const words = [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join('').trim()
      if (!words || element.closest(':disabled, option, .leaving, dialog:not([open])') || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
      const back = backOf(element)
      const [low, high] = [brightness(back), brightness(rgb(getComputedStyle(element).color, back))].sort((x, y) => x - y)
      const contrast = (high! + 0.05) / (low! + 0.05)
      if (contrast < 4.5) found.push(`"${words.slice(0, 30)}" ${contrast.toFixed(1)}`)
    }
    return found.join(', ')
  })

/** What stays unreadable. On a busy computer the colours of a new theme reach some words a moment later than others. */
export async function staysUnreadable(page: Page): Promise<string> {
  let found = await unreadable(page)
  for (let tries = 0; found && tries < 8; tries++) {
    await page.waitForTimeout(250)
    found = await unreadable(page)
  }
  return found
}
