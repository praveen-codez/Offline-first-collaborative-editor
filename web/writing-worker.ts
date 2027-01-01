// Runs the spelling and grammar engine beside the page, so that it never holds up typing. Harper brings a worker of
// its own, but that one starts from a "blob:" address, which our security headers refuse.
import type { Dialect, Finding } from '../core/writing.ts'
import { startEngine, type Engine } from './writing-engine.ts'

export type ToWorker = { start: string; english: Dialect } | { check: string }
export type FromWorker = { ready: true } | { checked: string; found: Finding[] } | { failed: string }

const answer = (message: FromWorker) => self.postMessage(message)
let engine: Promise<Engine> | null = null

self.addEventListener('message', ({ data }: MessageEvent<ToWorker>) => {
  const failed = (error: unknown) => answer({ failed: String(error) })
  if ('start' in data) {
    engine = startEngine(data.start, data.english)
    engine.then(() => answer({ ready: true }), failed)
  } else engine?.then(async (ready) => answer({ checked: data.check, found: await ready.check(data.check) })).catch(failed)
})
