// People must reach a new version by themselves: at once if they have not typed, or by a button if they have.
import { readFile } from 'node:fs/promises'
import http from 'node:http'
import type { Page } from 'playwright-core'
import { Checks } from '../server/local.ts'
import { appIsStored, launch, watch } from './page.ts'

const checks = new Checks()
const check = checks.check.bind(checks)
const TYPES: Record<string, string> = { js: 'text/javascript', css: 'text/css', html: 'text/html' }
let release = 1
let missingScripts = 0 // how many requests for the page's script to answer with 404
// Serves dist/, with the release number in the page and in the service worker's list of files.
const site = http.createServer(async (request, response) => {
  const path = new URL(request.url!, 'http://x').pathname.replace(/\/$/, '/index.html')
  if (path.startsWith('/assets/') && path.endsWith('.js') && missingScripts-- > 0) {
    response.writeHead(404).end()
    return
  }
  try {
    let body: string | Buffer = await readFile('dist' + path)
    if (path === '/index.html') body = body.toString().replace('<html', `<html data-release="v${release}"`)
    if (path === '/sw.js') body = body.toString().replace(/(url:"index\.html",revision:")/, `$1${release}`)
    response.setHeader('content-type', TYPES[path.split('.').at(-1)!] ?? 'text/plain')
    response.end(body)
  } catch {
    response.writeHead(404).end()
  }
})
await new Promise<void>((r) => site.listen(8806, r))
const browser = await launch()
const version = (page: Page) => page.evaluate(() => document.documentElement.dataset.release)
try {
  const device = await browser.newContext()
  const page = await device.newPage()
  watch(page, 'Asha', check)
  await page.goto('http://127.0.0.1:8806/')
  await appIsStored(page)
  await page.reload()
  check('the first version is stored', await version(page), 'v1')

  release = 2
  await page.reload()
  await page.waitForFunction(() => document.documentElement.dataset.release === 'v2')
  check('an untouched page moves to the new version', await version(page), 'v2')

  // There is no server here to sign up with, so the page finds an account it remembers.
  await page.evaluate(() => localStorage.setItem('account', JSON.stringify({ user: { id: 'a', name: 'Asha', email: null, guest: false }, google: false })))
  await page.reload()
  await page.fill('#name', 'Asha')
  await page.click('#open')
  await page.locator('.cm-content').click()
  await page.keyboard.type('my text')
  release = 3
  await page.evaluate(async () => void (await (await navigator.serviceWorker.ready).update()))
  await page.waitForSelector('#update:not([hidden])')
  check('a page in use is not reloaded', await version(page), 'v2')
  await page.click('#reload')
  await page.waitForFunction(() => document.documentElement.dataset.release === 'v3')
  await page.waitForSelector('.cm-content')
  check('the button moves it on and keeps the text', await page.locator('.cm-content').innerText(), 'my text')

  missingScripts = 2
  const visitor = await (await browser.newContext()).newPage()
  visitor.setDefaultTimeout(15_000)
  await visitor.goto('http://127.0.0.1:8806/')
  check('a page whose script is missing says so', await visitor.locator('#starting').isVisible(), true)
  await visitor.waitForSelector('#join:not([hidden])')
  check('and starts by itself once it is there', await visitor.locator('#starting').isVisible(), false)
} catch (error) {
  check('no errors', error, 'none')
} finally {
  await browser.close()
  site.close()
}
checks.finish()
