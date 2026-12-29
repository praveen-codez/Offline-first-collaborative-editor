// Simulated people for the tour, ten unless told otherwise. They use the app's own document, recorder and clash
// finder; only the network is imitated, by a copy of the document that stores and forwards changes like the real server.
import * as Y from 'yjs'
import type { Clash } from '../core/clashes.ts'
import { createDoc, textOf } from '../core/doc.ts'
import { announceOwner, createOwnerKey, type Owner } from '../core/owner.ts'
import { OwnerPolicy } from '../core/policy.ts'
import { NOTE, Recorder } from '../core/recorder.ts'
import { Ledger, type Result } from './ledger.ts'
import { PresenceClient } from './presence.ts'

const NAMES = ['Asha', 'Ravi', 'Meera', 'Kabir', 'Diya', 'Arjun', 'Zoya', 'Dev', 'Nila', 'Omar']
const START = 'The boat race starts at 5 on Sunday.\nBring 3 flags and 8 bottles of water.\nMeet near the old bridge.'
const NUMBERS = ['2', '4', '6', '7', '9', '12']
const WORDS = ['river', 'red', 'small', 'early', 'music', 'food', 'नाव', 'படகு', 'crew', '🚣']
const LONGEST = 45 // words

export interface SimPerson {
  name: string
  doc: Y.Doc
  recorder: Recorder
  presence: PresenceClient
  policy: OwnerPolicy
  owner: Owner | null
  online: boolean
}

export class Simulation {
  readonly people: SimPerson[]
  readonly server = createDoc()
  readonly ledger = new Ledger()
  private readonly random: () => number

  static async create(random: () => number = Math.random, names: readonly string[] = NAMES): Promise<Simulation> {
    return new Simulation(await createOwnerKey(), random, names)
  }

  private constructor(owner: Owner, random: () => number, names: readonly string[]) {
    this.random = random
    this.people = names.map((name, i) => {
      const doc = createDoc()
      const recorder = new Recorder(doc, { author: name, docId: owner.docId })
      const person = { name, doc, recorder, presence: new PresenceClient(doc, name), policy: new OwnerPolicy(doc, owner.docId), owner: i ? null : owner, online: true }
      recorder.isOnline = () => person.online
      this.ledger.follow(doc)
      return person
    })
    const [first] = this.people
    announceOwner(first!.doc, owner, first!.name, NOTE)
    textOf(first!.doc).insert(0, START)
    this.syncAll()
    for (const person of this.people) this.arrive(person)
  }

  /** Shows a person to everyone else who is online, as the server does when someone connects. */
  private arrive(person: SimPerson): void {
    const id = this.people.indexOf(person)
    person.presence.connected((data) => {
      for (const other of this.people) if (other !== person && other.online) other.presence.receive(id, data)
    })
  }
  private leave(person: SimPerson): void {
    person.presence.disconnected()
    const id = this.people.indexOf(person)
    for (const other of this.people) if (other !== person) other.presence.receive(id, new Uint8Array())
  }

  /** Sends what a person has, with its notes. */
  private send(person: SimPerson): void {
    person.recorder.closeNote()
    Y.applyUpdate(this.server, Y.encodeStateAsUpdate(person.doc, Y.encodeStateVector(this.server)), 'remote')
    person.presence.sent()
  }
  private receive(person: SimPerson): void {
    person.recorder.closeNote()
    Y.applyUpdate(person.doc, Y.encodeStateAsUpdate(this.server, Y.encodeStateVector(person.doc)), 'remote')
  }

  /** Brings everyone who is online up to date. */
  syncAll(): void {
    const online = this.people.filter((person) => person.online)
    for (const person of online) this.send(person)
    for (const person of online) this.receive(person)
  }

  setOnline(person: SimPerson, online: boolean): void {
    person.recorder.closeNote() // while isOnline() still gives the old answer
    person.online = online
    if (online) {
      this.syncAll()
      this.arrive(person)
    } else this.leave(person)
  }

  /** A few people, at random, for going offline. */
  some(count: number): SimPerson[] {
    const left = [...this.people]
    return Array.from({ length: count }, () => left.splice(this.upTo(left.length), 1)[0]!)
  }

  /**
   * One random person makes one edit. Those online send it, and some of the others receive it. Someone online
   * catches up before editing: a real delay is under a second, and people rarely type in one word at once.
   */
  async step(): Promise<void> {
    const person = this.pickOne(this.people)
    if (person.online) this.receive(person)
    await this.edit(person)
    if (!person.online) return
    this.send(person)
    for (const other of this.people) if (other.online && this.random() < 0.5) this.receive(other)
  }

  /** Edits a word outside open clashes, as the editor locks those. Prefers numbers, so that people often disagree. */
  private async edit(person: SimPerson): Promise<void> {
    person.recorder.closeNote()
    const text = textOf(person.doc)
    const before = text.toString()
    const clashes = await person.policy.clashes()
    if (text.toString() !== before) return // someone typed in this window meanwhile
    const free = ({ index, 0: word }: RegExpExecArray) =>
      !clashes.some(({ visible: { from, len } }) => index <= from + len && from <= index + word.length)
    const words = [...before.matchAll(/[\p{L}\p{N}\p{M}]+/gu)].filter(free)
    if (!words.length) return
    const numbers = words.filter(({ 0: word }) => /^\d+$/.test(word))
    const chance = this.random()
    const target = this.pickOne(chance < 0.4 && numbers.length ? numbers : words)
    const [word] = target
    const isNumber = /^\d+$/.test(word)
    person.presence.select({ anchor: target.index, head: target.index })
    person.doc.transact(() => {
      if (words.length > LONGEST || (chance > 0.9 && words.length > 8)) text.delete(target.index, word.length)
      else if (chance > 0.7) text.insert(target.index + word.length, ` ${this.pickOne(WORDS)}`)
      else {
        text.delete(target.index, word.length)
        text.insert(target.index, this.pickOne(isNumber ? NUMBERS : WORDS))
      }
    })
  }

  /** The owner settles one clash by choosing one of its versions at random. False if there was none. */
  async settleOne(): Promise<boolean> {
    const boss = this.people[0]!
    const first = async (): Promise<Clash | undefined> => (await boss.policy.clashes())[0]
    boss.recorder.closeNote()
    const clash = await first()
    if (!clash) return false
    const { recorder, owner } = boss
    if (clash.duplicates) await recorder.removeDuplicates(first, owner!)
    else await recorder.pick(first, this.pickOne(clash.versions).text, owner!)
    if (boss.online) this.syncAll()
    return true
  }

  /** Removes extra copies of matching edits now, as the owner's page otherwise does a moment later. */
  async tidy(): Promise<void> {
    const { policy, recorder, owner } = this.people[0]!
    const same = async () => (await policy.clashes()).find((clash) => clash.duplicates)
    recorder.closeNote()
    for (let i = 0; i < 50 && (await same()); i++) await recorder.removeDuplicates(same, owner!)
    this.syncAll()
  }

  /** Brings everyone online, then compares all ten copies and the server's with the separate record. */
  check(): Result {
    for (const person of this.people) if (!person.online) this.setOnline(person, true)
    this.syncAll()
    return this.ledger.check(new Map([...this.people.map(({ name, doc }) => [name, doc] as const), ['Server', this.server]]))
  }

  private upTo(n: number): number {
    return Math.floor(this.random() * n)
  }
  private pickOne<T>(list: readonly T[]): T {
    return list[this.upTo(list.length)]!
  }
}
