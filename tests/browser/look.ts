// How the site looks: both themes on a computer and a phone, text that can be read, and a clash that stays clear.
// Usage: node tests/browser/look.ts [folder for screenshots]
import type { Page } from 'playwright-core'
import { Checks, LocalServer } from '../server/local.ts'
import { device } from '../server/device.ts'
import { clashesOn, hasStatus, join, launch, OFFLINE, SAVED, textIn, typeAtEnd } from './page.ts'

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

/** What stays unreadable. On a busy computer the colours of a new theme reach some words a moment later than others. */
async function staysUnreadable(page: Page): Promise<string> {
  let found = await unreadable(page)
  for (let tries = 0; found && tries < 8; tries++) {
    await page.waitForTimeout(250)
    found = await unreadable(page)
  }
  return found
}

/** Words of a version that lie under something else, looking at both ends and the middle of every line. */
const covered = (page: Page) =>
  page.evaluate(() => {
    const found: string[] = []
    for (const part of document.querySelectorAll('.clash :is(.by, .words)')) {
      part.scrollIntoView({ block: 'center' })
      const range = document.createRange()
      range.selectNodeContents(part)
      for (const { left, right, top, bottom, width } of range.getClientRects()) {
        if (width < 2) continue
        const corners = [left + 1, (left + right) / 2, right - 1].flatMap((x) => [top + 2, bottom - 2].map((y) => document.elementFromPoint(x, y)))
        if (corners.some((top) => top?.closest('.version') !== part.closest('.version'))) found.push(part.textContent!)
      }
    }
    return [...new Set(found)].join(', ')
  })

/** Looks at the page as it is now in both themes and sizes, and leaves it on the first of each. */
async function lookAt(page: Page, name: string): Promise<void> {
  for (const [size, viewport] of Object.entries(SIZES)) {
    await page.setViewportSize(viewport)
    for (const colorScheme of THEMES) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await page.waitForFunction((want) => document.documentElement.dataset.theme === want, colorScheme)
      await page.evaluate(() => scrollTo(0, 0))
      await page.waitForTimeout(150)
      check(`${name}, ${size}, ${colorScheme}: all text can be read`, await staysUnreadable(page), '')
      check(`${name}, ${size}, ${colorScheme}: nothing scrolls sideways`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      if (shots) await page.screenshot({ path: `${shots}/${name}-${size}-${colorScheme}.png` })
      if (!(await page.locator('dialog[open], .folders > [open]').count())) check(`${name}, ${size}, ${colorScheme}: no version is covered`, await covered(page), '')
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
  await owner.click('#welcome .theme-picker button:has-text("Dark")')
  await owner.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  await owner.reload()
  await owner.waitForSelector('#join:not([hidden])')
  check('a choice is kept', await theme(owner), 'dark')
  check('and there from the first moment', await owner.evaluate(() => (window as any).firstTheme), 'dark')
  check('the picker shows it', await owner.locator('#welcome .theme-picker [aria-pressed=true]').innerText(), 'Dark')
  await owner.click('#welcome .theme-picker button:has-text("Auto")')
  await owner.waitForFunction(() => document.documentElement.dataset.theme === 'light')

  // A lamp goes out and on again, and the colours change while it is dark.
  const choose = (name: string) => owner.click(`#welcome .theme-picker button:has-text("${name}")`)
  const errors: string[] = []
  owner.on('pageerror', (error) => errors.push(error.message))
  await owner.waitForSelector('.lamp', { state: 'detached' })
  await owner.evaluate(() => {
    new MutationObserver(() => { const lamp = document.querySelector('.lamp i:last-child'); (window as any).darkness = lamp && Number(getComputedStyle(lamp).opacity) }).observe(document.documentElement, { attributeFilter: ['data-theme'] })
  })
  for (const [name, want] of [['Dark', 'dark'], ['Light', 'light']] as const) {
    await choose(name)
    await owner.waitForFunction((want) => document.documentElement.dataset.theme === want, want)
    check(`${name} comes while the lamp is out`, await owner.evaluate(() => (window as any).darkness > 0.8), true)
    await owner.waitForSelector('.lamp', { state: 'detached' })
  }
  await choose('Dark')
  await choose('Light')
  await owner.waitForTimeout(1200) // longer than both movements
  check('the last of two quick choices counts', `${await theme(owner)} ${await owner.locator('.lamp').count()}`, 'light 0')
  await owner.emulateMedia({ reducedMotion: 'reduce' })
  await choose('Dark')
  check('without movement it changes at once', `${await theme(owner)} ${await owner.locator('.lamp').count()}`, 'dark 0')
  await choose('Auto')
  check('and none of it fails', errors.join(), '')
  await owner.emulateMedia({ reducedMotion: 'no-preference' })
  await lookAt(owner, 'home')
  await owner.waitForFunction(() => !document.querySelector('#last-word *'))
  check('the headline ends as it is read aloud', await owner.locator('#headline').evaluate((line) => line.textContent === line.getAttribute('aria-label')), true)

  // The tour, in its window and as a page of its own
  await owner.click('#tour-line a')
  await owner.frameLocator('#tour iframe').locator('#try .clash').waitFor()
  check('the tour opens in a window', await owner.locator('#tour').evaluate((window: HTMLDialogElement) => window.open), true)
  await owner.frameLocator('#tour iframe').locator('#lessons a[aria-current]').press('Escape')
  await owner.waitForFunction(() => !(document.getElementById('tour') as HTMLDialogElement).open)
  check('Escape inside it closes it, and nothing goes on running', await owner.locator('#tour iframe').count(), 0)
  check('and nobody has left the page', await owner.locator('#welcome').isVisible(), true)
  const tour = await newPage()
  await tour.goto(`${server.site}demo`)
  await tour.waitForSelector('#try .clash')
  await lookAt(tour, 'tour-versions')
  check('the example shows both versions', await clashesOn(tour), 'Asha: 6 | Ravi: 7')
  await tour.click('#try .version:has-text("Ravi")')
  await tour.waitForSelector('#try-restart:not([hidden])')
  await tour.waitForFunction(() => !document.querySelector('.dropped'))
  check('choosing settles it', (await tour.locator('#try .cm-line').first().innerText()).trim(), 'Start: 7 pm')
  await tour.click('#try-restart')
  await tour.waitForSelector('#try .clash')
  await tour.fill('#try .clash input', '8')
  await tour.press('#try .clash input', 'Enter')
  await tour.waitForSelector('#try-restart:not([hidden])')
  check('another answer can be typed', (await tour.locator('#try .cm-line').first().innerText()).trim(), 'Start: 8 pm')
  for (const lesson of ['offline', 'story', 'roles']) {
    await tour.click('.lesson:not([hidden]) > .next-lesson')
    check(`Next goes on to ${lesson}`, await tour.locator('.lesson:not([hidden])').getAttribute('id'), lesson)
    check('and takes the keyboard along', await tour.evaluate(() => document.activeElement?.id), `${lesson}-title`)
    await lookAt(tour, `tour-${lesson}`)
  }

  // The offline lesson ticks itself off.
  await tour.click('#lessons a[href="#offline"]')
  const ticked = () => tour.locator('#offline-steps .done').count()
  const [asha, ravi] = [tour.locator('#offline .person').first(), tour.locator('#offline .person').last()]
  await ravi.locator('[role=switch]').uncheck()
  check('a step is ticked off', await ticked(), 1)
  for (const [person, word] of [[asha, ' Asha was here.'], [ravi, ' Ravi too.']] as const) {
    await person.locator('.cm-content').click()
    await tour.keyboard.press('Control+End')
    await tour.keyboard.type(word)
  }
  await tour.waitForFunction(() => document.querySelectorAll('#offline-steps .done').length === 2)
  check('the two windows differ', (await asha.locator('.cm-content').innerText()) === (await ravi.locator('.cm-content').innerText()), false)
  await ravi.locator('[role=switch]').check()
  await tour.waitForFunction(() => document.getElementById('offline-result')!.textContent)
  check('every step is done', await ticked(), 3)
  await tour.close()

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

  // One size scales everything on wide screens. Small and short ones keep their letters, and room for the text.
  for (const [width, height, letters] of [[320, 568, 17], [844, 390, 17], [768, 1024, 17], [1920, 1080, 17], [2560, 1440, 20], [3840, 2160, 26]] as const) {
    await owner.setViewportSize({ width, height })
    await owner.waitForTimeout(150)
    const name = `${width}x${height}`
    check(`${name}: the letters are ${letters} px`, await owner.evaluate(() => Math.round(parseFloat(getComputedStyle(document.documentElement).fontSize))), letters)
    check(`${name}: nothing scrolls sideways`, await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    check(`${name}: nothing in the bar overlaps`, await owner.evaluate(() => {
      const range = document.createRange()
      const boxes = [...document.querySelectorAll('#bar :is(#title, #role, #status, #menus button, .right button)')].map((part) => {
        if (part.id !== 'status') return part.getBoundingClientRect()
        range.selectNodeContents(part) // the words may be wider than their box
        return range.getBoundingClientRect()
      }).filter((box) => box.width > 1)
      return boxes.every((a, i) => boxes.slice(i + 1).every((b) => a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1))
    }), true)
    // A click has to reach the letter under the pointer, at every size.
    const line = owner.locator('.cm-line', { hasText: 'Dark blue words' })
    await line.scrollIntoViewIfNeeded()
    const at = await line.evaluate((line) => {
      const letters = document.createTreeWalker(line, NodeFilter.SHOW_TEXT).nextNode()!
      const range = document.createRange()
      range.setStart(letters, 5)
      range.setEnd(letters, 6)
      const { left, top, height } = range.getBoundingClientRect()
      return { x: left + 1, y: top + height / 2 }
    })
    await owner.mouse.click(at.x, at.y)
    check(`${name}: a click puts the cursor where it points`, await owner.evaluate(() => `${getSelection()!.anchorNode?.textContent} ${getSelection()!.anchorOffset}`), 'Dark blue words 5')
    if (shots) await owner.screenshot({ path: `${shots}/size-${name}.png` })
  }
  await owner.setViewportSize({ width: 844, height: 390 })
  await owner.evaluate(() => scrollTo(0, 300))
  await owner.waitForTimeout(150)
  check('held sideways, only the tools stay at the top', await owner.evaluate(() => `${document.getElementById('bar')!.getBoundingClientRect().bottom <= 0} ${Math.round(document.getElementById('tools')!.getBoundingClientRect().top)}`), 'true 0')
  check('and most of the screen is text', await owner.evaluate(() => (document.querySelector('.folders')!.getBoundingClientRect().top - document.getElementById('tools')!.getBoundingClientRect().bottom) / innerHeight > 0.7), true)
  await owner.setViewportSize(SIZES.computer)
  await owner.evaluate(() => scrollTo(0, 0))

  await owner.focus('#account-open')
  await owner.keyboard.press('Enter')
  await owner.keyboard.press('Tab')
  check('the menu opens with the keyboard', await owner.evaluate(() => document.activeElement?.id), 'new-document')
  await lookAt(owner, 'menu')
  await owner.keyboard.press('Escape')
  check('and closes again', await owner.locator('#account-menu').isVisible(), false)
  check('which gives the focus back', await owner.evaluate(() => document.activeElement?.id), 'account-open')

  // The menus above the tools
  const focused = () => owner.evaluate(() => document.activeElement?.textContent)
  await owner.focus('#menu-File')
  await owner.keyboard.press('ArrowDown')
  check('a menu opens with the keyboard, on its first entry', await focused(), 'New document')
  await owner.keyboard.press('ArrowRight')
  check('the arrows go on to the next menu', `${await focused()} / ${await owner.locator('.menu:popover-open').count()}`, 'UndoCtrl+Z / 1')
  await owner.keyboard.press('Escape')
  check('Escape closes it and gives the focus back', await owner.evaluate(() => document.activeElement?.id), 'menu-Edit')
  await typeAtEnd(owner, '')
  const before = await textIn(owner)
  await owner.keyboard.press('Shift+Home')
  await owner.click('#menu-Format')
  await owner.click('.menu:popover-open button:has-text("Bold")')
  check('an entry does what its button does', await owner.locator('#tools [aria-label="Bold"]').getAttribute('aria-pressed'), 'true')
  await owner.click('#menu-Format')
  check('and is ticked while it is on', await owner.locator('.menu:popover-open button:has-text("Bold")').getAttribute('aria-checked'), 'true')
  for (const colorScheme of THEMES) {
    await owner.emulateMedia({ colorScheme })
    check(`menu, ${colorScheme}: all text can be read`, await staysUnreadable(owner), '')
    if (shots) await owner.screenshot({ path: `${shots}/menu-format-${colorScheme}.png` })
  }
  await owner.emulateMedia({ colorScheme: 'light' })
  const bold = owner.locator('.menu:popover-open button:has-text("Bold")')
  await bold.hover()
  check('the entry under the pointer is filled with colour', await bold.evaluate((entry) => getComputedStyle(entry).backgroundImage !== 'none'), true)
  await bold.click()
  check('the text itself stayed the same', await textIn(owner), before)
  await owner.click('#menu-View')
  await owner.click('.menu:popover-open button:has-text("Line numbers")')
  check('lines can be numbered', await owner.locator('#editor .cm-lineNumbers').count(), 1)
  await owner.click('#menu-View')
  await owner.click('.menu:popover-open button:has-text("Line numbers")')
  check('and not', await owner.locator('#editor .cm-lineNumbers').count(), 0)
  await owner.click('#menu-Help')
  await owner.click('.menu:popover-open button:has-text("Keyboard shortcuts")')
  await owner.waitForSelector('#keys-window[open]')
  await lookAt(owner, 'keys')
  await owner.click('#keys-close')

  // The bar at the bottom
  await typeAtEnd(owner, '')
  await owner.keyboard.press('Control+Home')
  check('it says where the cursor is', await owner.locator('#place').innerText(), 'Line 1, column 1')
  check('and that the text is in both places', await owner.locator('#saved span').allInnerTexts().then((all) => all.join(', ')), 'On this device, On the server')
  await owner.click('#saved')
  await owner.waitForSelector('#saved-facts li')
  check('a click explains it', (await owner.locator('#saved-facts strong').allInnerTexts()).slice(0, 3).join(', '), 'On this device, On the server, Opens without internet')
  if (shots) await owner.screenshot({ path: `${shots}/saved.png` })
  await owner.keyboard.press('Escape')
  await typeAtEnd(owner, '')
  await owner.keyboard.press('Control+s')
  check('Ctrl+S shows it too', await owner.locator('#saved-menu').isVisible(), true)
  await owner.keyboard.press('Escape')
  const stays = () => owner.evaluate(() => [document.documentElement.scrollHeight <= innerHeight, document.getElementById('top')!.getBoundingClientRect().top === 0, Math.round(document.getElementById('foot')!.getBoundingClientRect().bottom) === innerHeight].join())
  await owner.locator('.desk').evaluate((desk) => desk.scrollTo(0, desk.scrollHeight))
  check('only the page moves between the two bars', await stays(), 'true,true,true')
  await owner.locator('.desk').evaluate((desk) => desk.scrollTo(0, 0))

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
  await pages[0]!.waitForSelector('#offline-badge:not([hidden])')
  check('a badge says so', await pages[0]!.locator('#offline-badge').innerText(), OFFLINE)
  check('and the bar keeps the colour of the theme', await pages[0]!.locator('#bar').evaluate((bar) => {
    const colour = (value: string) => Object.assign(bar.appendChild(document.createElement('i')), { style: `color: ${value}` })
    const probe = colour('var(--bar)')
    const want = getComputedStyle(probe).color
    probe.remove()
    return getComputedStyle(bar).backgroundColor === want
  }), true)
  await pages[0]!.locator('#offline-badge').evaluate((badge) => Promise.all(badge.getAnimations().map((one) => one.finished))) // it bounces in
  for (const width of [1500, 1280, 1000, 760, 390]) {
    await pages[0]!.setViewportSize({ width, height: 780 })
    check(`the badge covers nothing at ${width}`, await pages[0]!.evaluate(() => {
      const badge = document.getElementById('offline-badge')!.getBoundingClientRect()
      const others = [...document.querySelectorAll('#bar :is(#title, #role, #menus button, .right button)')].map((one) => one.getBoundingClientRect()).filter(({ width }) => width)
      return badge.left >= 0 && badge.right <= innerWidth && others.every((one) => one.right <= badge.left + 1 || one.left >= badge.right - 1 || one.bottom <= badge.top + 1 || one.top >= badge.bottom - 1)
    }), true)
  }
  await pages[0]!.setViewportSize(SIZES.computer)
  await lookAt(pages[0]!, 'offline')
  for (const page of pages) {
    await page.context().setOffline(false)
    await hasStatus(page, SAVED)
  }
  check('it says when the connection is back', await pages[0]!.locator('#offline-badge.is-back').innerText(), SAVED)
  await pages[0]!.waitForSelector('#offline-badge', { state: 'hidden' })
  await owner.waitForSelector('.clash')
  check('both versions are there', await clashesOn(owner), 'Asha: 6 | Ravi: 7 or maybe 8')
  await lookAt(owner, 'clash')

  // Ten versions of the same words, and three of others
  const many = await join(await newPage(), 'Praveen', server.site, check)
  await typeAtEnd(many, 'Boats: 5\nDay: Monday\nFood: rice')
  await hasStatus(many, SAVED)
  const others = ['Asha', 'Ravi', 'Meera', 'Kabir', 'Diya', 'Omar', 'Zoya', 'Ichigo', 'Leela', 'Noor'].map((name) => ({ name, ...device(server.socketUrl(new URL(many.url()).hash.slice(1)), name) }))
  for (const { sync } of others) sync.connect()
  while (others.some(({ text }) => !text.toString().endsWith('rice'))) await many.waitForTimeout(50)
  for (const { sync } of others) sync.disconnect()
  for (const [i, { doc, text }] of others.entries()) {
    doc.transact(() => {
      text.delete(7, 1)
      text.insert(7, i === 4 ? 'as many as we can borrow from the club by the end of the week, or else none' : `${i + 10}`)
    })
    if (i > 2) continue
    const day = text.toString().indexOf('Monday')
    doc.transact(() => {
      text.delete(day, 6)
      text.insert(day, ['Friday', 'Sunday', 'Tuesday'][i]!)
    })
  }
  for (const { sync } of others) sync.connect()
  await many.waitForFunction(() => document.querySelectorAll('.clash .version').length === 13)
  for (const { sync } of others) sync.disconnect()
  await lookAt(many, 'versions')

  // The strip, and choosing with the keyboard
  const inClash = () => many.evaluate(() => [...document.querySelectorAll('.clash')].findIndex((box) => box.contains(document.activeElement)))
  await many.focus('#clash-next')
  await many.keyboard.press('Enter')
  check('Next goes to the first clash', await inClash(), 0)
  await many.click('#clash-next')
  check('then to the second', await inClash(), 1)
  await many.click('#clash-next')
  check('and round again', await inClash(), 0)
  await many.click('#clash-previous')
  check('Previous goes back', await inClash(), 1)
  await many.keyboard.press('Tab')
  check('Tab goes to the next version', await many.evaluate(() => document.activeElement?.textContent), await many.locator('.clash').nth(1).locator('.version').nth(1).textContent())
  const words = await many.locator(':focus .words').innerText()
  await many.keyboard.press('Enter')
  await many.waitForSelector('.chosen')
  check('Enter chooses it, and it glows', await many.locator('.chosen').innerText(), words)
  if (shots) await many.screenshot({ path: `${shots}/chosen.png` })
  await many.waitForSelector('.chosen', { state: 'detached' })
  check('one clash is left', await many.locator('.clash').count(), 1)
  check('with nothing to go back to', await many.locator('#clash-previous').isVisible(), false)
  const two = others.slice(0, 2)
  for (const { sync } of two) sync.connect()
  await many.fill('.clash input', 'about 13')
  await many.press('.clash input', 'Enter')
  await many.waitForFunction(() => !document.querySelector('.clash'))
  check('and then the strip is gone', await many.locator('#clash-strip').evaluate((strip) => strip.clientHeight), 0)

  // One of the chosen words clashes again while they still glow. The end of the glow must not take a half typed answer with it.
  while (two.some(({ text }) => !text.toString().startsWith('Boats: about 13\n'))) await many.waitForTimeout(20)
  for (const { sync } of two) sync.disconnect()
  for (const [i, { doc, text }] of two.entries()) {
    doc.transact(() => {
      text.delete(14, 1)
      text.insert(14, `${i}`)
    })
  }
  const glowed = await many.locator('.chosen').count()
  for (const { sync } of two) sync.connect()
  await many.fill('.clash input', 'half an answer')
  check('new versions came while the words glowed', glowed, 1)
  await many.waitForTimeout(2000)
  check('a half typed answer outlives the glow', await many.inputValue('.clash input'), 'half an answer')
  for (const { sync } of two) sync.disconnect()

  // What others changed, for the owner to keep or undo
  for (const { doc, text, sync } of two) {
    sync.connect()
    doc.transact(() => {
      const at = text.toString().indexOf('rice')
      if (at >= 0) text.delete(at, 4)
      text.insert(text.length, ' soup and bread')
    })
  }
  await many.fill('.clash input', '')
  await many.click('.clash .version')
  await many.waitForFunction(() => !document.querySelector('.clash') && !document.getElementById('review-open')!.hidden)
  await many.click('#review-open')
  await many.waitForSelector('.was-removed')
  await lookAt(many, 'review')
  for (const { sync } of two) sync.disconnect()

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
  await owner.evaluate(() => new MutationObserver((_changes, watcher) => {
    if (!document.querySelector('.flying-page')) return
    watcher.disconnect()
    document.body.dataset.flew = 'yes'
  }).observe(document.body, { childList: true }))
  await owner.press('#commit-message', 'Enter')
  await owner.waitForSelector('#commit-list .message')
  await owner.waitForSelector('.flying-page', { state: 'detached' })
  check('a copy of the page flew into the folder', await owner.evaluate(() => document.body.dataset.flew), 'yes')
  check('and an older page lies under this one', await owner.locator('#editor.committed').count(), 1)
  await lookAt(owner, 'commits')
  await owner.click('#history > summary')
  await owner.waitForSelector('#history li')
  check('one folder closes the other', await owner.locator('#commits').getAttribute('open'), null)
  await lookAt(owner, 'history')
  await owner.click('#commits > summary')
  await typeAtEnd(owner, ' and paddles')
  await owner.click('#commit-list button:has-text("Restore...")')
  await lookAt(owner, 'compare')

  // The opening page for somebody who comes back, and for somebody who follows a link
  const again = await owner.context().newPage()
  await again.goto(server.site)
  await again.waitForSelector('#join:not([hidden])')
  const names = () => again.locator('#recent-list .name').allInnerTexts()
  check('the document is on the list, by its title', (await names()).join(), 'Trip to the lake')
  check('with its first words on a small page', (await again.locator('.small-page span').innerText()).startsWith('Everyone brings something.\ntents\nropes'), true)
  await again.waitForSelector('#ready.yes')
  check('and the page says that it opens without internet', await again.locator('#ready').innerText(), 'Stored on this device: this editor opens without internet.')
  await again.evaluate(() => {
    const id = (n: number) => String(n).padStart(32, '0')
    const more = ['Class play: who brings what, who paints the scenery and who sells the tickets', 'படகுகள்', 'Shopping', '', 'Physics notes', 'Letters', 'Songs']
    const list = JSON.parse(localStorage.getItem('recent-documents')!)
    localStorage.setItem('recent-documents', JSON.stringify([...list, ...more.map((title, n) => ({ place: n === 2 ? `${id(n)}/c0ffee000001` : id(n), title }))]))
  })
  await again.reload()
  await again.waitForSelector('#join:not([hidden])')
  await lookAt(again, 'returning')
  await again.click('[aria-label="Remove Shopping from this list"]')
  check('it bursts', await again.locator('.popping .bit').count(), 20)
  check('one can be removed', `${(await names()).length} ${(await names()).includes('Shopping')}`, '7 false')
  check('and the keyboard stays on the list', await again.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Remove Untitled document from this list')
  await again.waitForSelector('.popping', { state: 'detached' })
  await again.click('#recent-list .latest .remove')
  check('without the first, the next is the large one', await again.locator('#recent-list li').evaluateAll((all) => all.map((one) => one.classList.contains('latest')).join()), 'true,false,false,false,false,false')
  await again.click('#recent-list a:has-text("Physics notes")')
  await again.waitForSelector('#app:not([hidden])')
  check('a click opens it', new URL(again.url()).hash, `#${'4'.padStart(32, '0')}`)
  check('and nothing of the opening page stays', await again.locator('.cm-content').count(), 1)
  await again.close()
  const linked = await newPage()
  await linked.goto(owner.url())
  await linked.waitForSelector('#join:not([hidden])')
  check('a link asks only for a name', await linked.locator('#welcome :is(#recent, #tour-line)').evaluateAll((tiles) => tiles.filter((tile) => tile.checkVisibility()).length), 0)
  await lookAt(linked, 'linked')

  const demo = await newPage()
  await demo.goto(`${server.site}demo#ten`)
  await demo.waitForSelector('.person')
  await lookAt(demo, 'demo')
  await demo.click('#play')
  await demo.waitForFunction(() => document.querySelectorAll('.is-offline').length === 5)
  await demo.waitForTimeout(1500)
  if (shots) await demo.screenshot({ path: `${shots}/demo-offline.png` })
  await demo.waitForSelector('#result:not([hidden])', { timeout: 40_000 })
  await lookAt(demo, 'demo-result')
  await demo.setViewportSize({ width: 1920, height: 1080 })
  await demo.evaluate(() => document.getElementById('controls')!.parentElement!.scrollIntoView())
  await demo.waitForTimeout(500)
  if (shots) await demo.screenshot({ path: `${shots}/demo-projector.png` })
} finally {
  await browser.close()
  server.stop()
}
checks.finish()
