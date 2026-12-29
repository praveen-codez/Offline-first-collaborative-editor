// How the site looks: both themes on a computer and a phone, text that can be read, and a clash that stays clear.
// Usage: node tests/browser/look.ts [folder for screenshots]
import type { Page } from 'playwright-core'
import { Checks, LocalServer } from '../server/local.ts'
import { clashesOn, hasStatus, join, launch, OFFLINE, SAVED, typeAtEnd } from './page.ts'

const server = new LocalServer(8830)
const checks = new Checks()
const check = checks.check.bind(checks)
const shots = process.argv[2]
const THEMES = ['light', 'dark'] as const
const SIZES = { computer: { width: 1280, height: 800 }, phone: { width: 390, height: 780 } }

const browser = await launch()
const newPage = async (options: Parameters<typeof browser.newContext>[0] = {}) => (await browser.newContext({ viewport: SIZES.computer, colorScheme: 'light', ...options })).newPage()
const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset.theme)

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

/** Looks at the page as it is now in both themes and sizes, and leaves it on the first of each. */
async function lookAt(page: Page, name: string): Promise<void> {
  for (const [size, viewport] of Object.entries(SIZES)) {
    await page.setViewportSize(viewport)
    for (const colorScheme of THEMES) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await page.waitForFunction((want) => document.documentElement.dataset.theme === want, colorScheme)
      await page.waitForTimeout(150)
      check(`${name}, ${size}, ${colorScheme}: all text can be read`, await unreadable(page), '')
      check(`${name}, ${size}, ${colorScheme}: nothing scrolls sideways`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      if (shots) await page.screenshot({ path: `${shots}/${name}-${size}-${colorScheme}.png` })
    }
  }
  await page.setViewportSize(SIZES.computer)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' })
}

try {
  await server.start()

  // The theme
  const owner = await newPage()
  await owner.addInitScript(() => {
    // What the page looks like when its body first appears, before the app's own script has run.
    new MutationObserver((_changes, watcher) => {
      if (!document.body) return
      watcher.disconnect()
      ;(window as any).firstTheme = document.documentElement.dataset.theme
    }).observe(document, { childList: true, subtree: true })
  })
  await owner.goto(server.site)
  await owner.waitForSelector('#join:not([hidden])')
  check('it follows the device', await theme(owner), 'light')
  await owner.emulateMedia({ colorScheme: 'dark' })
  await owner.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  await owner.emulateMedia({ colorScheme: 'light' })
  await owner.click('#join .theme-picker button:has-text("Dark")')
  await owner.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  await owner.reload()
  await owner.waitForSelector('#join:not([hidden])')
  check('a choice is kept', await theme(owner), 'dark')
  check('and there from the first moment', await owner.evaluate(() => (window as any).firstTheme), 'dark')
  check('the picker shows it', await owner.locator('#join .theme-picker [aria-pressed=true]').innerText(), 'Dark')
  await owner.click('#join .theme-picker button:has-text("Auto")')
  await owner.waitForFunction(() => document.documentElement.dataset.theme === 'light')
  await lookAt(owner, 'home')

  // A document with a bit of everything
  await join(owner, 'Praveen', server.site, check)
  await owner.locator('.cm-content').focus()
  for (const line of ['# Trip to the lake', 'Everyone brings something. ', '- tents', 'ropes']) {
    await owner.keyboard.type(line)
    await owner.keyboard.press('Enter')
  }
  await owner.keyboard.press('Enter')
  await owner.keyboard.type('Dark blue words')
  await owner.keyboard.press('Shift+Home')
  await owner.click('#tools [aria-label="Text colour"]')
  await owner.click('#tool-panel [aria-label="Text colour 6"]')
  await owner.keyboard.press('End')
  await owner.keyboard.press('Enter')
  await owner.click('#tools [aria-label="Clear formatting"]')
  await owner.keyboard.type('Boats: 5')
  await hasStatus(owner, SAVED)
  await lookAt(owner, 'editor')

  // The bar, the menu and the tools
  check('the first line is the title', `${await owner.locator('#title').innerText()} / ${await owner.title()}`, 'Trip to the lake / Trip to the lake - Variorum')
  const rows = () => owner.locator('#tools .group').evaluateAll((groups) => new Set(groups.map((group) => Math.round(group.getBoundingClientRect().top))).size)
  check('the tools are in one row', await rows(), 1)
  check('and all fit on a computer', await owner.locator('#tools').evaluate((tools) => tools.scrollWidth <= tools.clientWidth), true)
  await owner.focus('#account-open')
  await owner.keyboard.press('Enter')
  await owner.keyboard.press('Tab')
  check('the menu opens with the keyboard', await owner.evaluate(() => document.activeElement?.id), 'new-document')
  await lookAt(owner, 'menu')
  await owner.keyboard.press('Escape')
  check('and closes again', await owner.locator('#account-menu').isVisible(), false)
  check('which gives the focus back', await owner.evaluate(() => document.activeElement?.id), 'account-open')

  // Several people change the same number offline.
  const people = [['Asha', '6'], ['Ravi', '7 or maybe 8']] as const
  const pages = await Promise.all(people.map(async ([name]) => join(await newPage(), name, owner.url(), check)))
  await Promise.all(pages.map((page) => page.waitForFunction(() => document.querySelector('.cm-content')?.textContent?.includes('Boats: 5'))))
  for (const page of pages) {
    await page.context().setOffline(true)
    await hasStatus(page, OFFLINE)
  }
  for (const [i, page] of pages.entries()) {
    // Below the last words is an empty line, which every document with a heading or a list has.
    await typeAtEnd(page, '')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('End')
    await page.keyboard.press('Backspace')
    await page.keyboard.type(people[i]![1])
  }
  await lookAt(pages[0]!, 'offline')
  for (const page of pages) {
    await page.context().setOffline(false)
    await hasStatus(page, SAVED)
  }
  await owner.waitForSelector('.clash')
  check('both versions are there', await clashesOn(owner), 'Asha: 6 | Ravi: 7 or maybe 8')
  await lookAt(owner, 'clash')

  // Ten people in the bar, on widths between a phone and a computer too
  await owner.evaluate(() => {
    const names = ['Asha', 'Ravi', 'Meera', 'Kabir', 'Diya', 'Omar', 'Zoya', 'Ichigo', 'Leela']
    document.getElementById('people')!.replaceChildren(...names.map((name, i) => {
      const person = document.createElement('li')
      person.className = `ink-${i}`
      person.dataset.initial = name[0]
      person.textContent = name
      return person
    }))
  })
  for (const width of [1280, 1000, 760, 641, 360]) {
    await owner.setViewportSize({ width, height: 780 })
    check(`ten people fit at ${width}`, await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.getElementById('title')!.clientWidth >= 100), true)
    await owner.waitForTimeout(250) // the letters slide into place
    if (shots) await owner.screenshot({ path: `${shots}/ten-${width}.png`, clip: { x: 0, y: 0, width, height: 200 } })
  }
  await owner.setViewportSize(SIZES.computer)
  await owner.focus('#people')
  await owner.waitForTimeout(250)
  check('the title keeps its room', await owner.evaluate(() => document.getElementById('title')!.scrollWidth <= document.getElementById('title')!.clientWidth), true)
  check('their names open for the keyboard', await owner.locator('#people li').last().evaluate((person) => getComputedStyle(person).fontSize !== '0px'), true)
  if (shots) await owner.screenshot({ path: `${shots}/ten-names.png`, clip: { x: 0, y: 0, width: 1280, height: 200 } })
  await owner.click('#people-open')
  await lookAt(owner, 'people')
  await owner.click('#people-close')
  await owner.click('#commits > summary')
  await owner.fill('#commit-message', 'First plan')
  await owner.press('#commit-message', 'Enter')
  await owner.waitForSelector('#commit-list .message')
  await lookAt(owner, 'commits')
  await owner.click('#history > summary')
  await owner.waitForSelector('#history li')
  check('one folder closes the other', await owner.locator('#commits').getAttribute('open'), null)
  await lookAt(owner, 'history')
  await owner.click('#commits > summary')
  await typeAtEnd(owner, ' and paddles')
  await owner.click('#commit-list button:has-text("Restore...")')
  await lookAt(owner, 'compare')

  const demo = await newPage()
  await demo.goto(`${server.site}demo`)
  await demo.waitForSelector('.person')
  await lookAt(demo, 'demo')
} finally {
  await browser.close()
  server.stop()
}
checks.finish()
