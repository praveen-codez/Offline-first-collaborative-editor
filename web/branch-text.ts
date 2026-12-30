// Gets the text of another branch from the server, for merging it and for looking into it without going there.
import type { BranchId } from '../core/branches.ts'
import type { Ask } from '../core/room-messages.ts'

const LIMIT = 15_000 // ms to wait
type Source = Uint8Array | null

export class BranchTexts {
  private readonly ask: (ask: Ask) => void
  private readonly waiting = new Map<BranchId, { answer: Promise<Source>; done: (source: Source) => void }>()
  private coming: BranchId | null = null

  constructor(ask: (ask: Ask) => void) {
    this.ask = ask
  }

  /** The whole branch as a Yjs update, or null if the server does not answer. */
  get(id: BranchId): Promise<Source> {
    const asked = this.waiting.get(id)
    if (asked) return asked.answer
    const answer = new Promise<Source>((resolve) => {
      const done = (source: Source) => {
        clearTimeout(timer)
        this.waiting.delete(id)
        resolve(source)
      }
      const timer = setTimeout(done, LIMIT, null)
      queueMicrotask(() => this.waiting.set(id, { answer, done }))
    })
    queueMicrotask(() => this.ask({ ask: 'fetch', id }))
    return answer
  }

  /** The server says which branch comes next. */
  announce(id: BranchId): void {
    this.coming = id
  }
  receive(source: Uint8Array): void {
    if (this.coming !== null) this.waiting.get(this.coming)?.done(source)
    this.coming = null
  }
}
