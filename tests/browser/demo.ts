// The demo page in a real browser: ten people, the "nothing lost" check, settling, typing in it, and offline use.
// Usage: node tests/browser/demo.ts [address of a deployed site, or - for a local server] [folder for screenshots].
import type { Page } from 'playwright-core'
import { Checks, LocalServer } from '../server/local.ts'
import { appIsStored, launch, watch } from './page.ts'

const deployed = process.argv[2] === '-' ? undefined : process.argv[2]
const shots = process.argv[3]
const server = new LocalServer(8808)
const checks = new Checks()
const check = checks.check.bind(checks)
if (!deployed) await server.start()
const site = deployed ?? server.site
const browser = await launch()
const picture = async (page: Page, name: string) => void (shots && (await page.locator('#story').screenshot({ path: `${shots}/${name}.png` })))
/**
 * The text of each window, without the clash boxes' buttons mattering: every window shows the same versions. An
 * editor only draws the lines near the screen, so each window is brought there first, and again if the windows above
 * it change their height.
 */
const texts = async (page: Page) => {
  const all: (string | null)[] = []
  for (const text of await page.locator('.person .cm-content').all()) {
    all.push(await text.evaluate(async (one) => {
      for (let frame = 0; frame < 5 || (frame < 200 && one.querySelector('.cm-gap')); frame++) {
        one.scrollIntoView({ block: 'center', behavior: 'instant' })
        await new Promise(requestAnimationFrame)
      }
      const copy = one.cloneNode(true) as HTMLElement
      for (const extra of copy.querySelectorAll('.own, .waiting, .was')) extra.remove()
      return copy.textContent
    }))
  }
  return all
}
/** How many clashes one window shows. It has to be on the screen, for the same reason. */
const clashesIn = (page: Page, window: 'first' | 'last') =>
  page.locator(`.person:${window}-child .cm-content`).evaluate(async (one) => {
    for (let frame = 0; frame < 5 || (frame < 200 && one.querySelector('.cm-gap')); frame++) {
      one.scrollIntoView({ block: 'center', behavior: 'instant' })
      await new Promise(requestAnimationFrame)
    }
    return one.querySelectorAll('.clash').length
  })
const verdict = async (page: Page) => {
  await page.waitForSelector('#result:not([hidden])', { timeout: 40_000 })
  return page.locator('#verdict').innerText()
}
try {
  const page = await browser.newPage()
  watch(page, 'Visitor', check)
  await page.goto(site)
  check('the opening page leads to the tour', await page.locator('#tour-line a').getAttribute('href'), '/demo')
  await page.goto(`${site}demo`)
  await page.click('#lessons a[href="#ten"]')
  await page.waitForSelector('.person')
  check('ten people', await page.locator('.person').count(), 10)

  await page.click('#play')
  await page.waitForSelector('.person.is-offline')
  check('the run finds nothing lost', await verdict(page), 'Nothing was lost')
  console.log('     ', await page.locator('#proof').innerText())
  await page.waitForTimeout(500)
  check('all ten windows show the same', new Set(await texts(page)).size, 1)
  console.log('     ', await page.locator('#clash-count').innerText())
  const clashes = await clashesIn(page, 'first')
  check('there is something for the owner to settle', clashes > 0, true)
  check('only the owner has buttons', await page.locator('.person:not(:first-child) .clash button').count(), 0)

  await page.locator('.person:first-child .clash .version').first().click()
  let left = clashes
  for (let tries = 0; tries < 50 && left >= clashes; tries++) {
    await page.waitForTimeout(100)
    left = await clashesIn(page, 'last')
  }
  check('a pick by hand reaches the others', left < clashes, true)
  await page.click('#settle')
  check('nothing is lost after settling', await verdict(page), 'Nothing was lost')
  await page.waitForFunction(() => !document.querySelector('#ten .clash'))
  check('and no clash is left', await page.locator('#clash-count').innerText(), 'No clashes.')

  // The visitor types in one window while that person is offline.
  const third = page.locator('.person').nth(2)
  await third.locator('input[role=switch]').uncheck()
  await third.locator('.cm-content').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type(' typed by hand')
  await page.waitForTimeout(700)
  check('offline typing stays in that window', (await texts(page)).filter((text) => text?.includes('typed by hand')).length, 1)
  await page.click('#verify')
  check('and arrives when back online', await verdict(page), 'Nothing was lost')
  check('in every window', (await texts(page)).filter((text) => text?.includes('typed by hand')).length, 10)
  await page.click('#history > summary')
  await page.waitForSelector('#history li')
  check('the history shows it', (await page.locator('#history').innerText()).includes('typed by hand'), true)

  // The second part: a branch, a clash settled in the preview, and the merge.
  const next = page.locator('#story-next')
  const press = async (name: string) => {
    await page.waitForFunction((t) => {
      const button = document.getElementById('story-next') as HTMLButtonElement
      return button.textContent === t && !button.disabled
    }, name)
    await next.click()
  }
  const copy = (id: string) => page.locator(`#${id} .cm-content`).innerText()
  const dots = () => page.locator('#story-graph circle').evaluateAll((all) => all.map((dot) => `${dot.getAttribute('class')} ${dot.getAttribute('cx')}`))
  await page.click('#lessons a[href="#story"]')
  await press('Start a branch')
  await press('Change both')
  await page.waitForFunction(() => document.getElementById('story-next')?.textContent === 'Merge into main...')
  check('the graph shows both branches', new Set((await dots()).map((dot) => dot.split(' ').at(-1))).size, 2)
  check('and names them', (await page.locator('#story-legend li').allInnerTexts()).join(), 'main,new plan')
  await picture(page, 'story-changed')
  await press('Merge into main...')
  await page.waitForSelector('#story-preview .clash')
  check('one clash, and no merge before the choice', `${await page.locator('#story-preview .clash').count()} ${await next.innerText()} ${await next.isDisabled()}`, '1 Merge true')
  await picture(page, 'story-clash')
  const before = await copy('story-main')
  await page.locator('#story-preview .version', { hasText: '7' }).click()
  await page.waitForFunction(() => !(document.getElementById('story-next') as HTMLButtonElement).disabled)
  check('main waits for the merge', await copy('story-main'), before)
  await press('Merge')
  await page.waitForSelector('#story-result:not([hidden])')
  check('nothing is lost in the merge', await page.locator('#story-verdict').innerText(), 'Nothing was lost')
  console.log('     ', await page.locator('#story-proof').innerText())
  check('main has all of it', (await copy('story-main')).split('\n').filter(Boolean).join(' '), 'The boat race starts at 7. Meet near the market. Bring water and hats.')
  check('the merge is a ring on main', (await dots()).at(-1)?.split(' ').slice(0, 2).join(' '), 'lane-main merge')
  await picture(page, 'story-merged')
  await page.setViewportSize({ width: 390, height: 780 })
  check('it fits a phone', await page.evaluate(() => document.documentElement.scrollWidth) <= 390, true)
  await picture(page, 'story-on-phone')
  await page.setViewportSize({ width: 1280, height: 720 })
  await press('Start again')
  await page.waitForFunction(() => document.querySelectorAll('#story-commits li').length === 1)
  check('the story starts again', await page.locator('#story-branch').isVisible(), false)

  await page.goto(site)
  await appIsStored(page)
  await page.context().setOffline(true)
  await page.goto(`${site}demo#ten`)
  await page.waitForSelector('.person')
  check('the demo opens with no internet', await page.locator('.person').count(), 10)
} catch (error) {
  check('no errors', error, 'none')
  console.log(server.output.slice(-600))
} finally {
  await browser.close()
}
checks.finish()
