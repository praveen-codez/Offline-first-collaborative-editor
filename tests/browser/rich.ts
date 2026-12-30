// Rich text in real browsers: formatting, lists, links, pictures, safe pasting, undo, merging offline and saving a copy.
import type { Page } from 'playwright-core'
import { Checks, LocalServer } from '../server/local.ts'
import { clashesOn, hasStatus, hasText, join, launch, OFFLINE, SAVED, textIn, typeAtEnd } from './page.ts'

const server = new LocalServer(8809)
const checks = new Checks()
const check = checks.check.bind(checks)
await server.start()
const browser = await launch()

const tool = (page: Page, name: string) => page.locator(`#tools button[aria-label="${name}"]`).click()
/** Every line as "class: text", with formatted letters as <class>text</>. */
const looks = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.cm-content .cm-line')].map((line) => {
      const kind = [...line.classList].filter((name) => /^(l-|a-|done)/.test(name)).join(' ')
      const read = (node: Node): string => {
        if (node instanceof Text) return node.data
        const box = node as HTMLElement
        const inside = [...box.childNodes].map(read).join('')
        if (box.tagName === 'IMG' && box.classList.contains('picture')) return `(picture ${(box as HTMLImageElement).alt})`
        const names = [...box.classList].filter((name) => name.startsWith('f-')).map((name) => name.slice(2)).join(' ')
        return names ? `<${names}>${inside}</>` : inside
      }
      return (kind ? `${kind}: ` : '') + [...line.childNodes].map(read).join('')
    }).join(' / '),
  )
const same = async (name: string, pages: Page[], want: string) => {
  for (const page of pages) {
    const start = Date.now()
    while ((await looks(page)) !== want && Date.now() - start < 6000) await page.waitForTimeout(50)
    check(name, await looks(page), want)
  }
}
const paste = (page: Page, html: string, plain = 'plain') =>
  page.evaluate(([h, p]) => {
    const data = new DataTransfer()
    if (h) data.setData('text/html', h)
    data.setData('text/plain', p!)
    document.querySelector('.cm-content')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, [html, plain])
const clear = async (page: Page) => {
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
}

try {
  const devices = await Promise.all([1, 2].map(() => browser.newContext()))
  const asha = await join(await devices[0]!.newPage(), 'Asha', server.site, check)
  const ravi = await join(await devices[1]!.newPage(), 'Ravi', asha.url(), check)

  // Letters
  await asha.locator('.cm-content').click()
  await asha.keyboard.type('one ')
  await asha.keyboard.press('Control+b')
  await asha.keyboard.type('two')
  await asha.keyboard.press('Control+b')
  await asha.keyboard.type(' three')
  await same('bold while typing reaches both', [asha, ravi], 'one <bold>two</> three')
  await asha.keyboard.press('Control+Shift+ArrowLeft')
  await tool(asha, 'Italic')
  await tool(asha, 'Superscript')
  await same('and on a selection', [asha, ravi], 'one <bold>two</> <italic super>three</>')
  await asha.keyboard.press('Control+z')
  await same('undo takes back formatting', [ravi], 'one <bold>two</> <italic>three</>')
  await asha.keyboard.press('Control+y')
  await tool(asha, 'Clear formatting')
  await same('clearing it', [ravi], 'one <bold>two</> three / ')

  // Lines
  await clear(asha)
  await asha.keyboard.type('# Plan')
  await asha.keyboard.press('Enter')
  await asha.keyboard.type('- milk')
  await asha.keyboard.press('Enter')
  await asha.keyboard.press('Tab')
  await asha.keyboard.type('eggs')
  await asha.keyboard.press('Enter')
  await asha.keyboard.press('Enter')
  await asha.keyboard.type('done')
  await same('a heading and lists, by keyboard', [asha, ravi], 'l-h1: Plan / l-bullet: milk / l-bullet: eggs / done / ')
  await tool(asha, 'Checklist')
  await ravi.locator('.tick').click()
  await same('ticking a box on the other screen', [asha, ravi], 'l-h1: Plan / l-bullet: milk / l-bullet: eggs / l-check done: done / ')
  await asha.locator('select[aria-label="Line up text"]').selectOption('center')
  await same('lining up a line', [ravi], 'l-h1: Plan / l-bullet: milk / l-bullet: eggs / l-check a-center done: done / ')
  check('the count', await asha.locator('#count').innerText(), '4 words, 16 characters')

  // Copying keeps the look; other pages cannot bring in anything unsafe.
  const copied = await asha.evaluate(() => {
    const data = new DataTransfer()
    const content = document.querySelector('.cm-content') as HTMLElement
    content.focus()
    return (async () => {
      getSelection()!.selectAllChildren(content)
      await new Promise((r) => setTimeout(r, 100))
      content.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }))
      return data.getData('text/html')
    })()
  })
  await clear(asha)
  await paste(asha, copied)
  await same('copy and paste', [asha, ravi], 'l-h1: Plan / l-bullet: milk / l-bullet: eggs / l-check a-center done: done / ')
  await clear(asha)
  await asha.evaluate(() => ((globalThis as Record<string, unknown>).hacked = false))
  await paste(
    asha,
    `<script>hacked = true</script><p>Hi <b>bold</b> <a href="javascript:hacked=true">bad</a> <a href="https://example.com/">good</a></p>
     <img src="x" onerror="hacked = true"><ol><li>first</li><li><i>second</i></li></ol><p style="font-size:99px">end</p>`,
  )
  await same('pasting from another page', [asha, ravi], 'Hi <bold>bold</> bad <link>good</> / l-number: first / l-number: <italic>second</> / end')
  check('nothing pasted can run', await asha.evaluate(() => (globalThis as Record<string, unknown>).hacked), false)

  // Links
  await clear(asha)
  await asha.keyboard.type('see this')
  await asha.keyboard.press('Control+Shift+ArrowLeft')
  await asha.keyboard.press('Control+k')
  await asha.locator('#tool-panel input').fill('javascript:alert(1)')
  await asha.keyboard.press('Enter')
  check('unsafe links are refused', await asha.locator('#tool-panel .problem').count(), 1)
  await asha.locator('#tool-panel input').fill('example.com/a')
  await asha.keyboard.press('Enter')
  await same('a link', [asha, ravi], 'see <link>this</>')

  // Pictures
  const png = await asha.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1200
    const pen = canvas.getContext('2d')!
    for (let i = 0; i < 4000; i++) {
      pen.fillStyle = `hsl(${i * 7} 80% 50%)`
      pen.fillRect((i * 73) % 1200, (i * 131) % 1200, 40, 40)
    }
    return canvas.toDataURL('image/png').split(',')[1]!
  })
  await asha.keyboard.press('Control+End')
  const file = { name: 'boat.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') }
  await asha.setInputFiles('#picture-file', file)
  await same('a picture reaches the other screen', [asha, ravi], 'see <link>this</>(picture )')
  await asha.locator('img.picture').click()
  await asha.locator('#tool-panel input').fill('A boat')
  await asha.keyboard.press('Enter')
  await same('and its description', [ravi], 'see <link>this</>(picture A boat)')

  // Offline: several pictures, and formatting from both people on the same words.
  for (const device of devices) await device.setOffline(true)
  for (const page of [asha, ravi]) await hasStatus(page, OFFLINE)
  for (let i = 0; i < 5; i++) {
    await typeAtEnd(asha, '')
    await asha.setInputFiles('#picture-file', file)
    await asha.locator('img.picture').nth(i + 1).waitFor()
  }
  await ravi.locator('.cm-content').focus()
  await ravi.keyboard.press('Control+Home')
  await ravi.keyboard.press('Control+Shift+ArrowRight')
  await ravi.keyboard.press('Control+b')
  await asha.keyboard.press('Control+Home')
  await asha.keyboard.press('Control+Shift+ArrowRight')
  await asha.keyboard.press('Control+i')
  for (const device of devices) await device.setOffline(false)
  for (const page of [asha, ravi]) await hasStatus(page, SAVED)
  await asha.waitForTimeout(500)
  const merged = await looks(asha)
  check('both formats are there after merging', /^<bold italic>see ?<\/>/.test(merged), true)
  await same('the same on both, with six pictures', [ravi], merged)
  check('six pictures', merged.split('(picture').length - 1, 6)

  server.stop()
  await server.start()
  const late = await join(await (await browser.newContext()).newPage(), 'Late', asha.url(), check)
  await same('all of it survives a restart', [late], merged)
  await hasStatus(asha, SAVED)
  await hasStatus(ravi, SAVED)

  // A clash inside formatted text: the box works, its words cannot be formatted, and a pick keeps the look.
  await clear(asha)
  await asha.waitForTimeout(600) // so that the new text is an edit of its own, not a replacement of the old
  await asha.keyboard.press('Control+b')
  await asha.keyboard.type('Boats: 5')
  await same('bold text to disagree about', [ravi], '<bold>Boats: 5</>')
  await hasStatus(asha, SAVED)
  await asha.waitForTimeout(400)
  for (const [device, page, value] of [[devices[0]!, asha, '6'], [devices[1]!, ravi, '7']] as const) {
    await device.setOffline(true)
    await hasStatus(page, OFFLINE)
    await typeAtEnd(page, '')
    await page.keyboard.press('Backspace')
    await page.keyboard.type(value)
  }
  for (const device of devices) await device.setOffline(false)
  for (const page of [asha, ravi]) await page.waitForSelector('.clash')
  check('a clash in bold text', await clashesOn(ravi), 'Asha: 6 | Ravi: 7')
  await asha.locator('.cm-content').focus()
  await asha.keyboard.press('Control+a')
  await asha.keyboard.press('Control+i')
  await asha.waitForTimeout(700)
  check('the clash is still open after formatting around it', await clashesOn(asha), 'Asha: 6 | Ravi: 7')
  await asha.locator('.clash button', { hasText: 'Ravi' }).click()
  await hasText(ravi, 'Boats: 7')
  check('a pick keeps the bold', await looks(ravi), '<bold italic>Boats: </><bold>7</>')

  await asha.locator('#history summary').click()
  await asha.locator('#history', { hasText: 'Changed formatting' }).waitFor()
  await asha.keyboard.press('Escape')

  // Find and replace, and saving a copy
  await clear(asha)
  await asha.keyboard.type('red boat, red car')
  await tool(asha, 'Find and replace')
  await asha.locator('.cm-search input[name=search]').fill('red')
  await asha.locator('.cm-search input[name=replace]').fill('blue')
  await asha.locator('.cm-search [name=replaceAll]').click()
  check('replace all', await textIn(asha), 'blue boat, blue car')
  await tool(asha, 'Save a copy')
  const [saved] = await Promise.all([asha.waitForEvent('download'), asha.locator('#tool-panel button', { hasText: 'Markdown' }).click()])
  check('the saved file is named after the text', saved.suggestedFilename(), 'blue boat blue car.md')

  // The drop-downs and the Format menu
  const faces = () => asha.evaluate(() => [...document.querySelectorAll('.cm-content .cm-line')].map((line) => [...line.childNodes].filter((node) => node.textContent).map((node) => {
    const { fontFamily, fontSize } = getComputedStyle(node instanceof Text ? line : (node as Element))
    return `${node.textContent}<${fontFamily.split(/[",]/).filter(Boolean)[0]!.split(' ')[0]} ${Math.round(parseFloat(fontSize) / parseFloat(getComputedStyle(document.documentElement).fontSize) * 16)}>`
  }).join('')).join(' / '))
  const pick = async (name: string, option: string) => {
    await asha.click(`#tools select[aria-label="${name}"]`)
    await asha.locator(`#tools select[aria-label="${name}"] option`, { hasText: new RegExp(`^${option}$`) }).click()
  }
  await clear(asha)
  await pick('Font', 'Handwriting')
  await asha.keyboard.type('Now')
  check('what is typed at once after choosing a font has it', await faces(), 'Now<Segoe 16>')
  await asha.keyboard.press('Enter')
  await asha.keyboard.type('next')
  check('and so has the next line', await faces(), 'Now<Segoe 16> / next<Segoe 16>')
  await pick('Text size', '30')
  await pick('Text size', '30')
  await asha.keyboard.type('Big')
  check('the same size chosen twice loses no letter either', await faces(), 'Now<Segoe 16> / next<Segoe 16>Big<Segoe 30>')
  await asha.focus('#tools select[aria-label="Font"]')
  await asha.keyboard.press('Enter')
  await asha.keyboard.press('Home')
  await asha.keyboard.press('Enter')
  await asha.keyboard.type('Now')
  check('nor does the keyboard', (await faces()).endsWith('Now<Atkinson 30>'), true)
  const inMenu = async (entry: string, option: string) => {
    await asha.keyboard.press('Control+a')
    await asha.click('#menu-Format')
    // On a busy computer the menu can still spring away from under the pointer, which closes the one beside it.
    const choose = async () => {
      await asha.locator('.menu:popover-open button', { hasText: new RegExp(`^${entry}`) }).first().click()
      await asha.locator('.side-menu:popover-open button', { hasText: new RegExp(`^${option}`) }).click({ timeout: 3000 })
    }
    await choose().catch(choose)
  }
  await inMenu('Font', 'Serif')
  check('the Format menu changes the font', new Set((await faces()).match(/<\w+/g)).size + (await faces()).slice(0, 4), `1${(await faces()).slice(0, 4)}`)
  const serif = await faces()
  await inMenu('Font', 'Handwriting')
  check('to the one that was chosen', `${serif.includes('Segoe')} ${(await faces()).includes('Segoe')}`, 'false true')
  await inMenu('Text size', '24')
  check('the size', new Set((await faces()).match(/\d+>/g)).size, 1)
  await inMenu('Line up', 'Centre')
  check('and where lines stand', (await looks(asha)).match(/a-center/g)?.length, 2)
  for (const entry of ['Text colour', 'Highlight']) {
    await asha.keyboard.press('Control+a')
    await asha.click('#menu-Format')
    await asha.locator('.menu:popover-open button', { hasText: entry }).click()
    await asha.locator('#tool-panel .swatch').nth(1).click()
  }
  check('and both colours', await asha.locator('.cm-content .f-color.f-highlight').count() > 0, true)
} catch (error) {
  check('no errors', error, 'none')
  console.log(server.output.slice(-800))
} finally {
  await browser.close()
}
checks.finish()
