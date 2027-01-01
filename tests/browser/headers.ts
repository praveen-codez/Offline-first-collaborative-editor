// The security headers: they are sent, and nothing the site does is stopped by them.
import { chromium } from 'playwright-core'
import { Checks, LocalServer } from '../server/local.ts'

const server = new LocalServer(8851)
const checks = new Checks()
const check = checks.check.bind(checks)

await server.start()
const sent = (await fetch(server.site)).headers
check('a policy is sent', sent.get('content-security-policy')?.includes("frame-ancestors 'self'"), true)
check('no type guessing', sent.get('x-content-type-options'), 'nosniff')

const browser = await chromium.launch({ executablePath: process.env.CHROME, channel: process.env.CHROME ? undefined : 'msedge' })
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const stopped: string[] = []
page.on('console', (message) => /Content Security Policy/i.test(message.text()) && stopped.push(message.text()))
page.on('pageerror', (error) => stopped.push(String(error)))

await page.goto(server.site)
await page.click('.theme-picker >> text=Dark')
await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
await page.reload()
check('the chosen theme is still there after a reload', await page.evaluate(() => document.documentElement.dataset.theme), 'dark')
await page.click('#tour-line a')
await page.frameLocator('#tour iframe').locator('#lessons').waitFor()
check('the tour opens in its frame', await page.locator('#tour iframe').count(), 1)
await page.click('#tour-close')
await page.click('#create-open')
await page.fill('#new-username', 'asha')
await page.fill('#new-password', 'correct horse battery')
await page.click('#create-form .main')
await Promise.all([page.waitForEvent('download'), page.click('#first-codes .download')])
await page.check('#codes-saved')
await page.click('#codes-done')
await page.locator('#signed-in').waitFor()
await page.fill('#name', 'Asha')
await page.click('#open')
await page.locator('.cm-content').click()
await page.keyboard.type('Typed under the policy')
await page.locator('#status', { hasText: /saved/i }).waitFor()
check('typing reaches the server', await page.locator('.cm-content').innerText(), 'Typed under the policy')

// The spelling and grammar engine is WebAssembly in a worker, which the policy has to allow.
await page.click('#writing')
await page.locator('#writing', { hasText: /Nothing to check|to check$/ }).waitFor({ timeout: 60_000 })
check('the writing check starts', await page.locator('#writing').innerText(), 'Nothing to check')
check('nothing was stopped', stopped.join('\n'), '')
await browser.close()
server.stop()
checks.finish()
