// Runs the server locally for a test, with its own storage folder, and can stop and restart it.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export class LocalServer {
  readonly port: number
  output = ''
  private readonly entry: string | undefined
  private readonly settings: Record<string, string>
  private readonly state = mkdtempSync(join(tmpdir(), 'editor-test-'))
  private process: ChildProcess | undefined

  constructor(port: number, entry?: string, settings: Record<string, string> = {}) {
    this.port = port
    this.entry = entry
    this.settings = settings
    process.on('exit', () => this.stop())
  }
  get site(): string {
    return `http://127.0.0.1:${this.port}/`
  }
  socketUrl(docId: string): string {
    return `ws://127.0.0.1:${this.port}/ws/${docId}`
  }

  async start(): Promise<void> {
    const args = ['node_modules/wrangler/bin/wrangler.js', 'dev', ...(this.entry ? [this.entry] : [])]
    args.push('--config', 'wrangler.jsonc', '--local', '--persist-to', this.state)
    args.push('--port', String(this.port), '--inspector-port', String(this.port + 1000)) // so tests can run side by side
    // Instead of .dev.vars, as a test must not depend on whether this computer has the Google secrets.
    const noSecrets = join(this.state, 'no-secrets.env')
    writeFileSync(noSecrets, '')
    args.push('--env-file', noSecrets)
    for (const [name, value] of Object.entries(this.settings)) args.push('--var', `${name}:${value}`)
    const server = spawn(process.execPath, args, {
      env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' },
      detached: process.platform !== 'win32',
    })
    this.process = server
    server.stdout.on('data', (d) => (this.output += d))
    server.stderr.on('data', (d) => (this.output += d))
    for (let i = 0; i < 240 && server.exitCode === null; i++) {
      const answer = await fetch(this.site).catch(() => null)
      if (answer?.ok) return
      if (answer) break // it is running but not serving the site, so waiting will not help
      await new Promise((r) => setTimeout(r, 125))
    }
    this.stop()
    throw new Error(`The server did not start:\n${this.output.slice(-3000)}`)
  }

  stop(): void {
    const server = this.process
    this.process = undefined
    if (!server?.pid || server.exitCode !== null) return
    if (process.platform === 'win32') execFileSync('taskkill', ['/T', '/F', '/PID', String(server.pid)], { stdio: 'ignore' })
    else process.kill(-server.pid)
  }
}

export class Checks {
  failures = 0
  check(name: string, got: unknown, want: unknown): void {
    const ok = got === want
    if (!ok) this.failures++
    console.log(ok ? 'ok  ' : 'FAIL', name, '->', got, ok ? '' : `(want ${want})`)
  }
  finish(): never {
    console.log(this.failures ? `${this.failures} FAILED` : 'all passed')
    process.exit(this.failures ? 1 : 0)
  }
}

export async function until(what: string, done: () => boolean, seconds = 15): Promise<void> {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; ) {
    if (done()) return
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error(`Timed out waiting for: ${what}`)
}
