// One in-memory person: a document, its recorder and the owner policy. Used by all clash tests.
import * as Y from 'yjs'
import type { Clash } from '../../core/clashes.ts'
import { createDoc, textOf } from '../../core/doc.ts'
import type { Owner } from '../../core/owner.ts'
import { OwnerPolicy } from '../../core/policy.ts'
import { Recorder, type NoteStorage } from '../../core/recorder.ts'

export class Person {
  readonly name: string
  readonly doc = createDoc()
  readonly recorder: Recorder
  online: boolean
  private readonly policy: OwnerPolicy

  constructor(name: string, docId: string, start?: Uint8Array, online = false, branch = '', storage: NoteStorage | null = null) {
    this.name = name
    this.online = online
    if (start) Y.applyUpdate(this.doc, start, 'remote')
    this.recorder = new Recorder(this.doc, { author: name, docId, branch, storage, isOnline: () => this.online })
    this.policy = new OwnerPolicy(this.doc, docId)
  }
  get text(): string {
    return textOf(this.doc).toString()
  }
  send(): Uint8Array {
    this.recorder.closeNote()
    return Y.encodeStateAsUpdate(this.doc)
  }
  receive(update: Uint8Array): void {
    this.recorder.closeNote()
    Y.applyUpdate(this.doc, update, 'remote')
  }
  replace(old: string, value: string): this {
    const at = this.text.indexOf(old)
    if (at < 0) throw new Error(`"${old}" is not in "${this.text}"`)
    return this.splice(at, old.length, value)
  }
  splice(at: number, length: number, value: string): this {
    this.doc.transact(() => {
      if (length) textOf(this.doc).delete(at, length)
      if (value) textOf(this.doc).insert(at, value)
    })
    return this
  }
  clashes(): Promise<Clash[]> {
    this.recorder.closeNote()
    return this.policy.clashes()
  }
  /** Removes the first set of duplicates, as the owner's page does by itself. */
  tidy(key: Owner): Promise<boolean> {
    return this.recorder.removeDuplicates(async () => (await this.clashes()).find((c) => c.duplicates), key)
  }
  /** Settles the first clash. */
  pick(value: string, key: Owner): Promise<boolean> {
    return this.recorder.pick(async () => (await this.clashes())[0], value, key)
  }
}

export function swap(one: Person, other: Person): void {
  const [a, b] = [one.send(), other.send()]
  one.receive(b)
  other.receive(a)
}

/** Repeatable random numbers from 0 to 1. The same generator as the prototype, so seeds mean the same runs. */
export const randomFrom = (seed: number) => (): number => {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
