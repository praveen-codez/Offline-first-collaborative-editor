// Ten people typing hard, key by key, over a bad network: lag, dead connections, crashes and server restarts.
// Clashes are compared with a separate model, built from what was on each person's screen.
// Even seeds have no crashes: a crash cuts notes short, so the model has to skip the words they touched.
// Usage: node tests/server/storm.ts [seconds] [seed] [port]. Only ever against a local server.
import * as Y from 'yjs'
import type { Clash } from '../../core/clashes.ts'
import { createDoc, noteKey, notesOf, textOf, type Note } from '../../core/doc.ts'
import { createOwnerKey, type Owner } from '../../core/owner.ts'
import { OwnerPolicy } from '../../core/policy.ts'
import { Recorder } from '../../core/recorder.ts'
import { watchClashes } from '../../web/clashes.ts'
import { SyncClient } from '../../web/sync.ts'
import { randomFrom } from '../clashes/person.ts'
import { unexplained } from '../unexplained.ts'
import { Checks, LocalServer, until } from './local.ts'

const seconds = Number(process.argv[2] ?? 30)
const seed = Number(process.argv[3] ?? 1)
const random = randomFrom(seed)
const upTo = (n: number) => Math.floor(random() * n)
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const WORDS = 14
const key = await createOwnerKey()
const server = new LocalServer(Number(process.argv[4] ?? 8811))
const url = server.socketUrl(key.docId)
const checks = new Checks()
const count = { keys: 0, picks: 0, offline: 0, killed: 0, dead: 0, crashes: 0, compared: 0, clashesSeen: 0, wrong: 0 }
const mixes = new Map<string, boolean>() // words mixed with no clash shown -> whether a dead connection was the cause
const cutOff = new Set<string>() // notes made on a dead connection that still looked online

/** What one note did to one word: a word is whatever lies between two spaces, and nobody types spaces. */
interface Screen { text: string; own: string } // own: only what this person typed there
const screens = new Map<string, Map<number, Screen>>() // note -> word -> what its author saw there afterwards
const typedLetters = new Map<string, string>() // "client:clock" -> letter
const unsure = new Set<number>() // words touched by a note that a crash cut short
const wordsIn = (doc: Y.Doc) => textOf(doc).toString().split(' ')
const wordAt = (doc: Y.Doc, index: number) => textOf(doc).toString().slice(0, index).split(' ').length - 1

/** The word a pick settled: where it typed, or else where the characters it deleted were. */
function wordOf(doc: Y.Doc, note: Note): number {
  const [client, clock] = note.to > note.from ? [note.client, note.from] : note.dels[0]!
  let before = ''
  for (let item = textOf(doc)._start; item; item = item.right) {
    if (item.id.client === client && item.id.clock <= clock && clock < item.id.clock + item.length) {
      if (!item.deleted && item.content instanceof Y.ContentString) before += item.content.str.slice(0, clock - item.id.clock)
      break
    }
    if (!item.deleted && item.content instanceof Y.ContentString) before += item.content.str
  }
  return before.split(' ').length - 1
}

/** Does something after a random lag, but never before what is already waiting. Separate timers can overtake each other. */
function inTurn(waiting: Promise<void>, work: () => void): Promise<void> {
  const due = Date.now() + upTo(200)
  return waiting.then(() => wait(Math.max(0, due - Date.now()))).then(work)
}

/** A connection with lag in both directions, that can also go silent without closing. Like a real one, it keeps messages in order. */
class BadSocket extends WebSocket {
  silent = false
  private sending = Promise.resolve()
  private arriving = Promise.resolve()
  private handler: ((event: MessageEvent<ArrayBuffer>) => void) | null = null
  constructor(address: string) {
    super(address)
    super.addEventListener('message', (event) => {
      this.arriving = inTurn(this.arriving, () => !this.silent && this.handler?.(event as MessageEvent<ArrayBuffer>))
    })
  }
  override set onmessage(handler: never) { this.handler = handler }
  override send(data: never): void {
    this.sending = inTurn(this.sending, () => !this.silent && this.readyState === 1 && super.send(data))
  }
}

class Bot {
  readonly name: string
  readonly owner: Owner | null
  doc!: Y.Doc
  recorder!: Recorder
  policy!: OwnerPolicy
  sync!: SyncClient
  watch!: ReturnType<typeof watchClashes>
  socket: BadSocket | null = null
  online = false
  cutOff = false
  shown: Clash[] = []
  private storage = new Map<string, string>()
  private disk: Uint8Array[] = []
  private alive = { value: true }
  private was = new Map<number, string>() // word -> its text before the open note
  private touched = new Map<number, string>() // word -> what this person has typed there
  private letters = 0

  constructor(name: string, owner: Owner | null) {
    this.name = name
    this.owner = owner
    this.open()
  }

  /** What opening the page does: load the saved document, recover, watch, connect. */
  private open(): void {
    const alive = (this.alive = { value: true })
    const doc = (this.doc = createDoc())
    for (const update of this.disk) Y.applyUpdate(doc, update, 'disk')
    const saved = this.storage
    let queue = Promise.resolve()
    this.recorder = new Recorder(doc, {
      author: this.name,
      docId: key.docId,
      storage: { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => void saved.set(k, v), removeItem: (k) => void saved.delete(k) },
    })
    // Like IndexedDB, saving finishes a moment after the edit, in order.
    let saving = 0
    doc.on('update', (update: Uint8Array) => {
      saving = Math.max(Date.now() + 5 + upTo(30), saving)
      const due = saving
      queue = queue.then(async () => {
        await wait(due - Date.now())
        if (alive.value) this.disk.push(update)
      })
    })
    this.recorder.recover()
    textOf(doc).observe((event) => {
      if (!event.transaction.local) return
      for (let item = textOf(doc)._start; item; item = item.right) {
        if (item.id.client !== doc.clientID || !(item.content instanceof Y.ContentString)) continue
        ;[...item.content.str].forEach((ch, i) => typedLetters.set(`${item!.id.client}:${item!.id.clock + i}`, ch))
      }
    })
    notesOf(doc).observe((event) => {
      if (!event.transaction.local || !alive.value) return
      for (const id of event.keysChanged) {
        const now = wordsIn(doc)
        const note = notesOf(doc).get(id)!
        if (this.cutOff && note.online) cutOff.add(id)
        const words: [number, string][] = note.sig ? [[wordOf(doc, note), '']] : [...this.touched]
        // Typing something and deleting it again in one note changes nothing.
        const changed = words.filter(([word]) => note.sig || now[word] || this.was.get(word))
        screens.set(id, new Map(changed.map(([word, own]) => [word, { text: now[word]!, own }])))
        if (!note.sig) this.touched = new Map()
      }
    })
    this.policy = new OwnerPolicy(doc, key.docId)
    this.shown = []
    this.watch = watchClashes({ doc, recorder: this.recorder, policy: this.policy, signer: () => this.owner, onChange: (found) => alive.value && (this.shown = found) })
    const bot = this
    this.sync = new SyncClient(doc, this.recorder, url, {
      Socket: class extends BadSocket { constructor(address: string) { super(address); bot.socket = this; bot.cutOff = false } } as unknown as new (url: string) => WebSocket,
    })
  }
  connect(): void {
    this.online = true
    this.sync.connect()
  }
  disconnect(): void {
    this.online = false
    this.sync.disconnect()
  }

  /** The tab dies at once: only what had reached the disk survives, and the open note's storage slot. */
  crash(): void {
    this.alive.value = false
    const [storage, disk] = [new Map(this.storage), [...this.disk]]
    for (const word of this.touched.keys()) unsure.add(word)
    this.touched = new Map()
    if (this.socket) this.socket.silent = true
    const kept = createDoc()
    for (const update of disk) Y.applyUpdate(kept, update)
    const has = Y.getState(kept.store, this.doc.clientID)
    for (const id of [...typedLetters.keys()]) {
      const [client, clock] = id.split(':').map(Number)
      if (client === this.doc.clientID && clock! >= has) typedLetters.delete(id) // may be lost, or already sent
    }
    // Notes that never reached the disk may be cut short too.
    for (const id of notesOf(this.doc).keys()) {
      if (!notesOf(kept).has(id) && id.startsWith(`${this.doc.clientID}:`)) for (const word of screens.get(id)?.keys() ?? []) unsure.add(word)
    }
    this.sync.disconnect()
    ;[this.storage, this.disk] = [storage, disk]
    this.open()
  }

  private locked(word: number): boolean {
    return this.shown.some(({ visible }) => wordAt(this.doc, Math.min(visible.from, textOf(this.doc).length)) === word)
  }

  /** Replaces a word key by key, like someone who selected it and typed. */
  async type(): Promise<void> {
    const text = textOf(this.doc)
    const { alive } = this
    const word = upTo(WORDS)
    if (this.locked(word) || !text.length) return
    const token = random() < 0.1 ? '' : `${this.name}${(this.letters++).toString(36)}${'xyzw'.slice(0, upTo(5))}`
    const place = () => {
      const before = wordsIn(this.doc).slice(0, word).join(' ')
      return { at: before.length + (word ? 1 : 0), length: wordsIn(this.doc)[word]!.length }
    }
    const first = place()
    if (!first.length && !token) return
    if (!this.touched.has(word)) this.was.set(word, wordsIn(this.doc)[word]!)
    this.touched.set(word, token.slice(0, 1))
    this.doc.transact(() => {
      if (first.length) text.delete(first.at, first.length)
      if (token) text.insert(first.at, token[0]!)
    })
    count.keys++
    let caret = Y.createRelativePositionFromTypeIndex(text, first.at + 1, -1)
    for (const [i, letter] of [...token.slice(1)].entries()) {
      await wait(random() < 0.12 ? 500 : 8 + upTo(50)) // sometimes long enough to be sent
      if (!alive.value || this.locked(word)) return
      const at = Y.createAbsolutePositionFromRelativePosition(caret, this.doc)!.index
      if (wordAt(this.doc, at) !== word) return
      if (!this.touched.has(word)) this.was.set(word, wordsIn(this.doc)[word]!)
      this.touched.set(word, token.slice(0, i + 2))
      text.insert(at, letter)
      caret = Y.createRelativePositionFromTypeIndex(text, at + 1, -1)
      count.keys++
    }
  }

  async pick(): Promise<void> {
    const clash = this.shown[upTo(this.shown.length)]
    if (!clash || clash.duplicates) return
    const text = random() < 0.7 ? clash.versions[upTo(clash.versions.length)]!.text : `P${(this.letters++).toString(36)}`
    if (await this.watch.pick(clash, text)) count.picks++
  }

  /** Compares the clash finder with the model, for what this person knows now. */
  async compare(): Promise<void> {
    this.recorder.closeNote()
    const clashes = await this.policy.clashes()
    if (this.recorder.open) return
    count.compared++
    count.clashesSeen += clashes.length
    const words = wordsIn(this.doc)
    const found = new Map<number, Clash[]>()
    for (const clash of clashes) {
      const word = wordAt(this.doc, clash.visible.from)
      found.set(word, [...(found.get(word) ?? []), clash])
    }
    const model = expected(this.doc)
    for (let word = 0; word < WORDS; word++) {
      if (unsure.has(word)) continue
      const { heads, open } = model[word]!
      if (!open && heads.length > 1 && new Set(heads.map((h) => h.text)).size > 1) {
        const ids = heads.map((h) => noteKey(h.note)).sort()
        mixes.set(ids.join(), ids.some((id) => cutOff.has(id)))
      }
      const boxes = found.get(word) ?? []
      const versions = boxes.flatMap((clash) => clash.versions)
      const right = open
        ? boxes.length === 1 && versions.length === heads.length && heads.every((head) => isShown(head, heads, versions))
        : (!boxes.length || (heads.length > 1 && !!boxes[0]!.duplicates)) && (heads.length !== 1 || words[word] === heads[0]!.text)
      if (right) continue
      const want = open && heads.map((h) => `${h.note.author}:${noteKey(h.note)}=${h.contested ? `${h.own} only` : h.text}`).join(' | ')
      if (count.wrong++ < 4) console.log('MISMATCH', this.name, { word, text: words[word], want, found: versions.map((v) => `${v.author}:${v.note}=${v.text}`).join(' | '), heads: heads.map((h) => `${h.note.author} ${h.text} ${h.note.online ? 'online' : 'offline'}${h.contested ? ' contested' : ''}${h.note.sig ? ' pick' : ''}`) })
    }
  }
}

/** One version for this person, saying what they wrote. */
function isShown({ note, text, own, contested }: Head, heads: Head[], versions: Clash['versions']): boolean {
  const shown = versions.find((version) => version.note === noteKey(note))?.text
  if (shown === undefined) return false
  if (!contested) return shown === text
  // Their screen showed a mix. The version must hold their own typing, once, and nobody else's that is listed.
  const others = heads.filter((head) => head.note.author !== note.author && head.own)
  return shown.includes(own) && shown.split(note.author).length <= 2 && !others.some((head) => shown.includes(head.own))
}

/** The rules of SPEC.md 6.2, for whole words only. */
interface Head { note: Note; text: string; own: string; contested: boolean; replacedBy: Note[] }
function expected(doc: Y.Doc): { heads: Head[]; open: boolean }[] {
  const saw = (note: Note, other: Note) => (note.seen[other.client] ?? 0) > other.n
  const total = (note: Note) => Object.values(note.seen).reduce((a, b) => a + b, 0)
  const notes = [...notesOf(doc).values()].sort((x, y) => total(x) - total(y) || x.client - y.client || x.n - y.n)
  const isOpen = (heads: Head[]) => new Set(heads.map((h) => h.text)).size > 1 && heads.some((h) => !h.note.online || h.contested)
  return Array.from({ length: WORDS }, (_, word) => {
    const all: Head[] = []
    for (const note of notes) {
      const screen = screens.get(noteKey(note))?.get(word)
      if (!screen) continue
      const heads = all.filter((h) => saw(note, h.note) && !h.replacedBy.some((by) => saw(note, by)))
      const open = !note.sig && isOpen(heads)
      for (const head of heads) if (!open || head.note.client === note.client) head.replacedBy.push(note)
      all.push({ note, ...screen, contested: open, replacedBy: [] })
    }
    const heads = all.filter((h) => !h.replacedBy.length)
    return { heads, open: isOpen(heads) }
  })
}

try {
  await server.start()
  // The first and last person are the owner, on two devices.
  const bots = [...'ABCDEFGHIJ'].map((name, i) => new Bot(name, i === 0 || i === 9 ? key : null))
  const writer = bots[0]!
  textOf(writer.doc).insert(0, Array.from({ length: WORDS }, (_, i) => `s${i}`).join(' '))
  writer.recorder.closeNote()
  screens.set([...notesOf(writer.doc).keys()][0]!, new Map(wordsIn(writer.doc).map((text, i) => [i, { text, own: text }])))
  for (const bot of bots) bot.connect()
  await until('everyone to start', () => bots.every((bot) => textOf(bot.doc).length > 0))

  let running = true
  const live = bots.map(async (bot) => {
    while (running) {
      const chance = random()
      if (chance < 0.05) {
        if (bot.online) (count.offline++, bot.disconnect())
        else bot.connect()
      } else if (chance < 0.07) (count.killed++, bot.socket?.close())
      else if (chance < 0.08 && bot.socket) {
        // The network dies without telling the browser, which finds out seconds later.
        count.dead++
        const { socket } = bot
        socket.silent = true
        bot.cutOff = true
        setTimeout(() => bot.socket === socket && bot.sync.networkLost(), 3000)
      } else if (chance < 0.09 && seed % 2) {
        count.crashes++
        bot.crash()
        if (random() < 0.7) bot.connect()
        else bot.online = false
      } else if (chance < 0.14) await bot.compare()
      else if (chance < 0.6 && bot.owner) await bot.pick()
      else await bot.type()
      await wait(20 + upTo(200))
    }
  })
  await wait(seconds * 500)
  server.stop()
  await wait(1500)
  await server.start()
  await wait(seconds * 500)
  running = false
  await Promise.all(live)

  const settle = async () => {
    for (const bot of bots) (bot.socket && (bot.socket.silent = false), bot.online || bot.connect(), bot.sync.networkLost())
    const same = () => new Set(bots.map((b) => textOf(b.doc).toString() + notesOf(b.doc).size)).size === 1 && bots.every((b) => !b.recorder.open)
    let since = 0
    await until('everyone to have the same text and notes', () => {
      if (!same()) since = 0
      else since ||= Date.now()
      return !!since && Date.now() - since > 2500
    }, 60)
  }
  await settle()
  for (const bot of bots) await bot.compare()
  const lists = await Promise.all(bots.map((bot) => bot.policy.clashes()))
  checks.check('every device lists the same clashes', new Set(lists.map((l) => JSON.stringify(l))).size, 1)
  console.log({ ...count, notes: notesOf(writer.doc).size, clashesAtEnd: lists[0]!.length, unsureWords: unsure.size, silentMixes: mixes.size, fromDeadConnections: [...mixes.values()].filter(Boolean).length })
  checks.check('no extra copies of matching text are left', lists[0]!.filter((clash) => clash.duplicates).length, 0)
  checks.check('clashes always match the model', count.wrong, 0)
  checks.check('every letter and deletion has a note', unexplained(writer.doc).slice(0, 5).join() || 'yes', 'yes')
  const present = new Map<string, string>()
  for (let item = textOf(writer.doc)._start; item; item = item.right) {
    if (item.content instanceof Y.ContentString) [...item.content.str].forEach((ch, i) => present.set(`${item!.id.client}:${item!.id.clock + i}`, ch))
  }
  checks.check('no letter was lost', [...typedLetters].filter(([id, ch]) => present.get(id) !== ch).length, 0)
  for (let i = 0; i < 80; i++) {
    writer.recorder.closeNote()
    const [clash] = await writer.policy.clashes()
    if (!clash) break
    writer.shown = [clash]
    if (clash.duplicates) await writer.recorder.removeDuplicates(async () => (await writer.policy.clashes())[0], key)
    else await writer.recorder.pick(async () => (await writer.policy.clashes())[0], clash.versions[0]!.text, key)
  }
  await settle()
  checks.check('the owner can settle everything', (await Promise.all(bots.map((b) => b.policy.clashes()))).flat().length, 0)
} catch (error) {
  checks.check('no errors', error, 'none')
  console.log(server.output.slice(-1500))
}
checks.finish()
