// Ten people in ten real browsers, typing with real keys: online, half offline, all offline, bad networks, settling.
// Usage: node tests/browser/ten.ts [folder for screenshots] [port]. Only ever against a local server.
import type { BrowserContext, Page } from 'playwright-core'
import * as Y from 'yjs'
import { notesOf, textOf } from '../../core/doc.ts'
import { device } from '../server/device.ts'
import { Checks, LocalServer, until } from '../server/local.ts'
import { unexplained } from '../unexplained.ts'
import { appIsStored, clashesOn, hasStatus, join, launch, OFFLINE, SAVED } from './page.ts'

const shots = process.argv[2]
const server = new LocalServer(Number(process.argv[3] ?? 8813))
const checks = new Checks()
const check = checks.check.bind(checks)
const measured: Record<string, unknown> = {}
const NAMES = ['Asha', 'Ravi', 'Meera', 'Kabir', 'Diya', 'Omar', 'Zoya', 'Praveen', 'Ichigo', 'Leela']
const PHONES = [4, 9]

interface Person { name: string; page: Page; context: BrowserContext; tokens: string[] }
const people: Person[] = []
const swallowed: string[] = [] // typed on the keyboard, but not in the typist's own text afterwards

/** The whole text of the editor. The page itself only holds the lines near the screen. */
const textOn = (page: Page) => page.evaluate(() => (document.querySelector('.cm-content') as any).cmTile.root.view.state.doc.toString() as string)
/** Puts the cursor at a word, or selects it. Everything after that is done with keys. */
const goTo = (page: Page, find: string, how: 'select' | 'end' | 'lineEnd') =>
  page.evaluate(([word, mode]) => {
    const view = (document.querySelector('.cm-content') as any).cmTile.root.view
    const from = view.state.doc.toString().indexOf(word)
    if (from < 0) return false
    const head = mode === 'lineEnd' ? view.state.doc.lineAt(from).to : from + word!.length
    view.focus()
    view.dispatch({ selection: { anchor: mode === 'select' ? from : head, head }, scrollIntoView: true })
    return true
  }, [find, how])
const type = (person: Person, text: string) => person.page.keyboard.type(text, { delay: 25 })
let made = 0
/** Types a new word that nobody else types, so that it can be looked for later. */
async function typeToken(person: Person, before = ' '): Promise<string> {
  const token = `${person.name}${(made++).toString(36)}z`
  await type(person, before + token)
  if ((await textOn(person.page)).includes(token)) person.tokens.push(token)
  else swallowed.push(`${token} by ${person.name}`)
  return token
}
const replace = async (person: Person, word: string, by: string) => {
  if (!(await goTo(person.page, word, 'select'))) throw new Error(`${person.name} cannot find ${word}`)
  await person.page.keyboard.press('Backspace')
  if (by) await type(person, by)
}
const offline = async (some: Person[], off: boolean) => {
  await Promise.all(some.map(({ context }) => context.setOffline(off)))
  if (off) await Promise.all(some.map(({ page }) => hasStatus(page, OFFLINE)))
}
const clashCount = (page: Page) => page.locator('#clash-count').innerText()
/** Waits until every page shows the same text and clashes, and returns how long that took. */
async function settled(what: string, seconds = 30): Promise<number> {
  const start = Date.now()
  let last = ''
  let since = 0
  let views: string[] = []
  while (Date.now() - start < seconds * 1000) {
    views = await Promise.all(people.map(async ({ page }) => `${await textOn(page)}\n${(await clashCount(page)).split('.')[0]}\n${await page.locator('#status').innerText()}`))
    const same = views.every((view) => view === views[0]) && views[0]!.endsWith(SAVED)
    if (!same || views[0] !== last) since = Date.now()
    last = same ? views[0]! : ''
    if (same && Date.now() - since >= 700) {
      check(`${what}: all ten show the same`, 'yes', 'yes')
      return since - start
    }
    await people[0]!.page.waitForTimeout(100)
  }
  check(`${what}: all ten show the same`, views.map((v, i) => `${NAMES[i]}: ${v.slice(-140)}`).join('\n'), 'yes')
  return -1
}
/** How long pages were blocked, and how long slow key presses took to show, since the last call. */
const slowness = async () => {
  const all = await Promise.all(people.map(({ page }) => page.evaluate(() => { const { keys, blocked } = (globalThis as any).slow; return { keys: keys.splice(0) as number[], blocked: blocked.splice(0) as number[] } })))
  const keys = all.flatMap((one) => one.keys).sort((a, b) => a - b)
  const blocked = all.flatMap((one) => one.blocked)
  return `${keys.length} key presses over 16 ms, middle ${keys[keys.length >> 1] ?? 0}, worst ${keys.at(-1) ?? 0} ms; page blocked over 50 ms ${blocked.length} times, worst ${Math.max(0, ...blocked)} ms`
}
const picture = async (name: string, ...who: number[]) => {
  if (shots) for (const i of who) await people[i]!.page.screenshot({ path: `${shots}/${name}-${NAMES[i]}.png` })
}
/** Formatting as shown, for the pages wide and tall enough to hold every line. */
const looks = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.cm-content .cm-line')].map((line) => `${[...line.classList].filter((c) => /^(l-|a-)/.test(c))}:${[...line.querySelectorAll('[class*="f-"]')].map((e) => `${[...e.classList].filter((c) => c.startsWith('f-'))}=${e.textContent}`)}`).join('\n'))

await server.start()
const browser = await launch()
const started = Date.now()
const stage = (name: string) => console.log(`\n-- ${name} (${Math.round((Date.now() - started) / 1000)} s)`)
try {
  const enter = async (i: number, url: string) => {
    const context = await browser.newContext({ viewport: PHONES.includes(i) ? { width: 390, height: 780 } : { width: 1280, height: 1000 } })
    const page = await context.newPage()
    await page.addInitScript(() => {
      const seen = ((globalThis as any).slow = { keys: [] as number[], blocked: [] as number[] })
      new PerformanceObserver((list) => list.getEntries().forEach((e) => e.name === 'keydown' && seen.keys.push(e.duration))).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit)
      new PerformanceObserver((list) => list.getEntries().forEach((e) => seen.blocked.push(Math.round(e.duration)))).observe({ type: 'longtask' })
    })
    page.on('console', (m) => m.type() === 'error' && !/ERR_INTERNET|WebSocket|Failed to (load|fetch)/.test(m.text()) && check(`console error for ${NAMES[i]}`, m.text().slice(0, 300), 'none'))
    people[i] = { name: NAMES[i]!, page: await join(page, NAMES[i]!, url, check), context, tokens: [] }
  }
  await enter(0, server.site)
  const owner = people[0]!
  const link = owner.page.url()
  await owner.page.keyboard.insertText(`Plan\n${NAMES.map((n) => `Notes of ${n}:`).join('\n')}\n`)
  await owner.page.keyboard.insertText(`${Array.from({ length: 9 }, (_, i) => `Item number${i} costs target${i} rupees today.`).join('\n')}\nThis whole sentence will be removed soon.\nEnd`)
  await hasStatus(owner.page, SAVED)
  await Promise.all(NAMES.slice(1).map((_, i) => enter(i + 1, link)))
  await settled('everyone joined')
  await Promise.all(people.map(({ page }) => appIsStored(page)))

  stage('1. All online')
  const late: number[] = []
  for (let i = 0; i < 5; i++) {
    await goTo(owner.page, 'End', 'lineEnd')
    const mark = String.fromCharCode(65 + i).repeat(3)
    const from = Date.now()
    await owner.page.keyboard.type(mark)
    await Promise.all(people.slice(1).map(({ page }) => page.waitForFunction((m) => [...document.querySelectorAll('.cm-content')].some((c) => (c.textContent ?? '').includes(m)) || (document.querySelector('.cm-content') as any).cmTile.root.view.state.doc.toString().includes(m), mark, { polling: 20 })))
    late.push(Date.now() - from)
  }
  measured['ms until all nine others see typing'] = late.join(', ')
  await Promise.all(people.map(async (person, i) => {
    const { page } = person
    await goTo(page, `Notes of ${person.name}:`, 'lineEnd')
    await typeToken(person)
    if (i === 1) { await page.keyboard.press('Control+b'); await typeToken(person); await page.keyboard.press('Control+b') }
    if (i === 2) for (const part of [' नमस्ते', ' दुनिया', ' क्षत्रिय']) { await page.keyboard.insertText(part); await page.waitForTimeout(150) }
    if (i === 3) await page.keyboard.insertText(' 👩‍👩‍👧 🎉 🇮🇳')
    if (i === 4) { await page.keyboard.press('Enter'); await type(person, '- milk'); await page.keyboard.press('Enter'); await typeToken(person, 'eggs ') }
    if (i === 5) await page.evaluate(() => { const data = new DataTransfer(); data.setData('text/html', '<p>pasted <b>bold</b> <i>words</i></p>'); data.setData('text/plain', 'x'); document.querySelector('.cm-content')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })) })
    if (i === 6) { await page.waitForTimeout(700); await type(person, ' mistake'); await page.keyboard.press('Control+z') }
    if (i === 7) { await type(person, ' wrong'); for (let k = 0; k < 6; k++) await page.keyboard.press('Backspace') }
    await typeToken(person)
  }))
  await settled('online typing')
  const first = await textOn(owner.page)
  for (const person of people) check(`${person.name}'s words are whole`, person.tokens.every((token) => first.includes(token)), true)
  check('Hindi is whole', first.includes('नमस्ते दुनिया क्षत्रिय'), true)
  check('emoji are whole', first.includes('👩‍👩‍👧 🎉 🇮🇳'), true)
  check('pasted words arrive', first.includes('pasted bold words'), true)
  check('undo and backspace left nothing', /mist|wro/.test(first), false)
  check('no clash while everyone is online', await clashCount(owner.page), '')
  const wide = people.filter((_, i) => !PHONES.includes(i))
  check('formatting is the same on all wide pages', new Set(await Promise.all(wide.map(({ page }) => looks(page)))).size, 1)

  // Known limit: two people replace the same word at the same moment.
  await Promise.all([replace(people[1]!, 'target8', 'seventy'), replace(people[2]!, 'target8', 'ninety')])
  await settled('same word at the same moment')
  const mixed = /number8 costs (.*) rupees/.exec(await textOn(owner.page))?.[1]
  measured['two people replace one word at once, online'] = `"${mixed}", clash shown: ${(await clashCount(owner.page)) !== ''}`

  measured['slowness: ten typing online'] = await slowness()
  stage('2. Half offline')
  const [on, off] = [people.slice(0, 5), people.slice(5)]
  await offline(off, true)
  await Promise.all([
    ...[0, 1, 2].flatMap((k) => [replace(on[k + 1]!, `target${k}`, `online${k}`), replace(off[k]!, `target${k}`, `offline${k}`)]),
    replace(on[4]!, 'target3', ''), replace(off[3]!, 'target3', 'kept3'),
    replace(on[0]!, 'target4', 'same4'), replace(off[4]!, 'target4', 'same4'),
  ])
  await Promise.all(people.map(async (person) => { await goTo(person.page, `Notes of ${person.name}:`, 'lineEnd'); await typeToken(person) }))
  await picture('2-offline', 5, 9)
  const reloaded = off[0]!
  const beforeReload = await textOn(reloaded.page)
  await reloaded.page.reload()
  await hasStatus(reloaded.page, OFFLINE)
  check('a reload while offline keeps everything', await textOn(reloaded.page), beforeReload)
  const back = Date.now()
  await offline(off, false)
  measured['ms until each is connected again'] = (await Promise.all(off.map(async ({ page }) => { await hasStatus(page, SAVED); return Date.now() - back }))).join(', ')
  measured['ms to merge after five reconnect'] = await settled('five reconnect')
  const shown = await clashesOn(owner.page)
  console.log('     clashes:', shown)
  for (const k of [0, 1, 2]) check(`clash ${k} has both versions`, shown.includes(`online${k}`) && shown.includes(`offline${k}`), true)
  check('deleting against changing is a clash', shown.includes('(deleted)') && shown.includes('kept3'), true)
  check('the same change is not a clash', shown.includes('same4'), false)
  check('and exactly those clashes', (await clashCount(owner.page)).split(' ')[0], '4')
  await picture('2-clashes', 0, 1, 9)

  stage('3. All offline, back one by one')
  await offline(people, true)
  await Promise.all(people.map(async (person, i) => {
    await replace(person, 'target5', `price${i}`)
    await goTo(person.page, `Notes of ${person.name}:`, 'lineEnd')
    await typeToken(person)
    if (i === 1) await replace(person, 'This whole sentence will be removed soon.', '')
    if (i === 2) { await goTo(person.page, 'whole sentence', 'end'); await typeToken(person) }
    if (i === 3) { await goTo(person.page, 'number6', 'end'); await person.page.keyboard.press('Enter') }
    if (i === 6) await replace(person, 'target6', 'moved6')
    if (i === 7 || i === 8) { await goTo(person.page, 'number7', 'select'); await person.page.keyboard.press(i === 7 ? 'Control+b' : 'Control+i') }
  }))
  // The first ones back go on typing while the rest arrive.
  let arriving = true
  const busy = people.slice(0, 3).map(async (person) => {
    while (arriving) {
      if (!(await goTo(person.page, `Notes of ${person.name}:`, 'lineEnd'))) break
      await typeToken(person)
    }
  })
  for (const person of people) {
    await person.context.setOffline(false)
    await person.page.waitForTimeout(300)
  }
  arriving = false
  await Promise.all(busy)
  measured['ms to merge after ten return one by one'] = await settled('ten return one by one')
  const ten = await clashesOn(owner.page)
  console.log('     clashes:', ten)
  check('the clash of ten has all ten versions', NAMES.filter((_, i) => new RegExp(`price${i}\\b`).test(ten)).length, 10)
  check('formatting is the same after merging', new Set(await Promise.all(wide.map(({ page }) => looks(page)))).size, 1)
  for (const i of [0, 1, 4, 9]) await goTo(people[i]!.page, 'number5', 'end')
  await picture('3-ten-versions', 0, 1, 9)
  for (const i of PHONES) check(`${NAMES[i]}'s phone does not scroll sideways`, await people[i]!.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)

  measured['share of a phone screen taken by the bars above the text'] = await people[9]!.page.evaluate(() => `${Math.round((document.getElementById('top')!.offsetHeight / innerHeight) * 100)}%`)
  measured['different colours for ten people'] = await owner.page.evaluate(() => new Set([document.getElementById('author')!, ...document.querySelectorAll('#people li')].map((e) => e.className)).size)
  await slowness()
  stage('4. Does the place where someone types move?')
  const [reader, above] = [people[3]!, people[6]!]
  for (const { page } of [reader, people[9]!]) await goTo(page, 'number7', 'end')
  const caretAt = (page: Page) => page.evaluate(() => { const view = (document.querySelector('.cm-content') as any).cmTile.root.view; return Math.round(view.coordsAtPos(view.state.selection.main.head)?.top ?? -9999) })
  await reader.page.waitForTimeout(300)
  const was = [await caretAt(reader.page), await caretAt(people[9]!.page)]
  await goTo(above.page, 'Plan', 'lineEnd')
  for (let i = 0; i < 6; i++) { await above.page.keyboard.press('Enter'); await type(above, 'new line above') }
  await settled('six lines typed above')
  measured['pixels the cursor moved: desktop, phone'] = `${(await caretAt(reader.page)) - was[0]!}, ${(await caretAt(people[9]!.page)) - was[1]!}`

  stage('5. Bad network and a server restart, while typing')
  let running = true
  const typing = people.map(async (person) => {
    while (running) {
      if (!(await goTo(person.page, `Notes of ${person.name}:`, 'lineEnd'))) break
      await typeToken(person)
      await person.page.waitForTimeout(100)
    }
  })
  for (let i = 0; i < 6; i++) {
    await people[7]!.context.setOffline(i % 2 === 0)
    await people[8]!.context.setOffline(i % 2 === 1)
    await owner.page.waitForTimeout(400)
  }
  await people[8]!.context.setOffline(false)
  server.stop()
  await owner.page.waitForTimeout(1000)
  await server.start()
  await owner.page.waitForTimeout(2000)
  running = false
  await Promise.all(typing)
  measured['slowness: bad network'] = await slowness()
  measured['ms to recover after a restart'] = await settled('bad network and restart', 45)

  stage('6. The owner settles while others type')
  running = true
  const others = people.slice(1).map(async (person) => {
    while (running) {
      if (!(await goTo(person.page, `Notes of ${person.name}:`, 'lineEnd'))) break
      await typeToken(person)
    }
  })
  const count = async () => Number((await clashCount(owner.page)).split(' ')[0] || 0)
  measured['clashes for the owner to settle'] = await count()
  const from = Date.now()
  let clicks = 0
  while ((await count()) && clicks < 40) {
    const left = await count()
    await owner.page.evaluate(() => scrollTo(0, 0))
    await goTo(owner.page, 'costs', 'end')
    const button = owner.page.locator('.clash button.version').first()
    if (!(await button.count())) { await owner.page.keyboard.press('PageDown'); clicks++; continue }
    await button.click()
    clicks++
    for (let i = 0; i < 30 && (await count()) >= left; i++) await owner.page.waitForTimeout(100)
  }
  measured['clicks and ms to settle them'] = `${clicks}, ${Date.now() - from}`
  running = false
  await Promise.all(others)
  measured['slowness: settling'] = await slowness()
  await settled('after settling')
  check('no clash is left', await clashCount(owner.page), '')
  await picture('6-end', 0, 9)

  stage('Was anything lost?')
  const reader2 = device(server.socketUrl(new URL(link).hash.slice(1)), 'Reader')
  reader2.sync.connect()
  const final = await textOn(owner.page)
  await until('the server copy to match', () => reader2.text.toString() === final)
  // Everything each page typed, in the order it was typed, including what was deleted since.
  const parts: { client: number; clock: number; text: string }[] = []
  for (let item = textOf(reader2.doc)._start; item; item = item.right) {
    if (item.content instanceof Y.ContentString) parts.push({ client: item.id.client, clock: item.id.clock, text: item.content.str })
  }
  parts.sort((a, b) => a.client - b.client || a.clock - b.clock)
  const authors = new Map([...notesOf(reader2.doc).values()].map((note) => [note.client, note.author]))
  const typedBy = (name: string) => parts.filter(({ client }) => authors.get(client) === name).map(({ text }) => text).join('')
  const lost = people.flatMap(({ name, tokens }) => tokens.filter((token) => !typedBy(name).includes(token)))
  check('every typed word is in the history', lost.join() || 'yes', 'yes')
  const gone = people.flatMap(({ tokens }) => tokens.filter((token) => !final.includes(token)))
  check('every word on a line of their own is still visible', gone.join() || 'yes', 'yes')
  check('no word appears twice', people.flatMap(({ tokens }) => tokens.filter((token) => final.split(new RegExp(`${token}\\b`)).length > 2)).join() || 'yes', 'yes')
  check('every letter has a note', unexplained(reader2.doc).length, 0)
  check('no broken characters', /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]|\ufffd/.test(final), false)
  check('no key press was ignored', swallowed.join('; ') || 'yes', 'yes')
  measured['words typed'] = made
  if (checks.failures) console.log('\nfinal text:\n' + final)
  reader2.sync.disconnect()
} catch (error) {
  check('no errors', error instanceof Error ? error.stack : error, 'none')
  console.log(server.output.slice(-800))
} finally {
  await browser.close()
}
console.log('\n', measured)
checks.finish()
