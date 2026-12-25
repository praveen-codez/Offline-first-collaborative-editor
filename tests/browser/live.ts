// The built site in a real browser with a local server: live typing, a server restart and a new device.
// Uses installed Edge on Windows and Chrome elsewhere; set CHROME to use another Chromium browser.
// SERVER_ENTRY runs another server file in place of the one in wrangler.jsonc.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright-core'

const PORT = 8797
const SITE = `http://127.0.0.1:${PORT}/`
const state = mkdtempSync(join(tmpdir(), 'editor-test-'))
let failures = 0
const check = (name: string, got: unknown, want: unknown) => {
  if (got !== want) failures++
  console.log(got === want ? 'ok  ' : 'FAIL', name, '->', got, got === want ? '' : `(want ${want})`)
}

let output = ''
async function startServer(): Promise<ChildProcess> {
  const args = ['node_modules/wrangler/bin/wrangler.js', 'dev', '--config', 'wrangler.jsonc', '--local', '--port', String(PORT), '--persist-to', state]
  if (process.env.SERVER_ENTRY) args.splice(2, 0, process.env.SERVER_ENTRY)
  const server = spawn(process.execPath, args, {
    env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' },
    detached: process.platform !== 'win32',
  })
  server.stdout.on('data', (d) => (output += d))
  server.stderr.on('data', (d) => (output += d))
  for (let i = 0; i < 120; i++) {
    if (server.exitCode !== null) break
    const answer = await fetch(SITE).catch(() => null)
    if (answer?.ok) return server
    if (answer) break // it is running but not serving the site, so waiting will not help
    await new Promise((r) => setTimeout(r, 250))
  }
  stopServer(server)
  throw new Error(`The server did not start:\n${output}`)
}
function stopServer(server: ChildProcess): void {
  if (server.exitCode !== null || !server.pid) return
  if (process.platform === 'win32') execFileSync('taskkill', ['/T', '/F', '/PID', String(server.pid)], { stdio: 'ignore' })
  else process.kill(-server.pid)
}

const open = async (name: string, url: string): Promise<Page> => {
  const page = await (await browser.newContext()).newPage()
  page.setDefaultTimeout(15_000)
  page.on('pageerror', (e) => check(`page error for ${name}`, e.message, 'none'))
  await page.goto(url)
  await page.fill('#name', name)
  await page.click('#join button')
  await hasStatus(page, 'All changes saved')
  return page
}
const hasStatus = (page: Page, text: string) =>
  page.waitForFunction((t) => document.getElementById('status')?.textContent === t, text)
const hasText = (page: Page, text: string) =>
  page.waitForFunction((t) => (document.querySelector('.cm-content') as HTMLElement)?.innerText === t, text)
const textIn = (page: Page) => page.locator('.cm-content').innerText()

let server = await startServer()
const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: process.platform === 'win32' ? 'msedge' : 'chrome' },
)
try {
  const asha = await open('Asha', SITE)
  const link = asha.url()
  check('the link holds the document ID', /#[0-9a-f]{32}$/.test(link), true)
  const ravi = await open('Ravi', link)

  await asha.locator('.cm-content').click()
  await asha.keyboard.type('There are 5 boats')
  await hasText(ravi, 'There are 5 boats')
  check('typing reaches the other window', await textIn(ravi), 'There are 5 boats')
  await ravi.locator('.cm-content').click()
  await ravi.keyboard.press('End')
  await ravi.keyboard.type(' today')
  await hasText(asha, 'There are 5 boats today')
  check('and back again', await textIn(asha), 'There are 5 boats today')
  await asha.keyboard.press('Control+z')
  await hasText(ravi, ' today')
  check('undo removes only own typing', await textIn(ravi), ' today')
  await asha.keyboard.press('Control+y')
  await hasText(ravi, 'There are 5 boats today')
  await hasStatus(asha, 'All changes saved')

  stopServer(server)
  await hasStatus(asha, 'Offline')
  await asha.keyboard.press('End')
  await asha.keyboard.type('!')
  server = await startServer()
  await hasText(ravi, 'There are 5 boats today!')
  check('windows reconnect after a restart', await textIn(ravi), 'There are 5 boats today!')
  await hasStatus(asha, 'All changes saved')

  // Close every window, so the text can only come from the server's storage.
  await asha.context().close()
  await ravi.context().close()
  stopServer(server)
  server = await startServer()
  const meera = await open('Meera', link)
  await hasText(meera, 'There are 5 boats today!')
  check('text survives a restart with no one connected', await textIn(meera), 'There are 5 boats today!')
} catch (error) {
  failures++
  console.log('FAIL', error)
  console.log(output.slice(-1500))
} finally {
  await browser.close()
  stopServer(server)
}
console.log(failures ? `${failures} FAILED` : 'all passed')
process.exit(failures ? 1 : 0)
