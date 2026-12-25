// Ten messy people on a real local server: random typing and deleting, going offline, and a server restart.
// Usage: node tests/server/bots.ts [seconds] [seed]
// A seed repeats the same choices, but network timing still varies between runs.
import { notesOf } from '../../core/doc.ts'
import { unexplained } from '../unexplained.ts'
import { device, newDocId } from './device.ts'
import { Checks, LocalServer, until } from './local.ts'

const seconds = Number(process.argv[2] ?? 15)
let seed = Number(process.argv[3] ?? 1)
const random = (n: number): number => (seed = (seed * 48271) % 2147483647) % n
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

const server = new LocalServer(8802)
const checks = new Checks()
const counts = { edits: 0, wentOffline: 0 }
try {
  await server.start()
  const url = server.socketUrl(newDocId())
  const bots = 'ABCDEFGHIJ'.split('').map((name) => ({ online: true, ...device(url, name), name }))
  for (const bot of bots) bot.sync.connect()

  let running = true
  const words = ['boat ', 'ship ', '5 ', '\n', 'हिन्दी ', 'x']
  const live = bots.map(async (bot) => {
    while (running) {
      const length = bot.text.length
      const at = random(length + 1)
      const action = random(20)
      if (action < 11) bot.text.insert(at, words[random(words.length)]!)
      else if (action < 19) bot.text.delete(at, Math.min(random(6), length - at))
      else {
        bot.online = !bot.online
        if (bot.online) bot.sync.connect()
        else { bot.sync.disconnect(); counts.wentOffline++ }
      }
      counts.edits++
      await wait(30 + random(250))
    }
  })
  await wait(seconds * 500)
  server.stop()
  await server.start()
  await wait(seconds * 500)
  running = false
  await Promise.all(live)

  for (const bot of bots) if (!bot.online) bot.sync.connect()
  const fresh = device(url, 'Late')
  fresh.sync.connect()
  const text = () => fresh.text.toString()
  const size = () => notesOf(fresh.doc).size
  await until('everyone to have the same text and notes', () =>
    bots.every((b) => b.text.toString() === text() && notesOf(b.doc).size === size()) && size() > 0, 40)

  console.log({ ...counts, notes: size(), characters: text().length })
  checks.check('all 10 bots and a new device match', new Set([...bots.map((b) => b.text.toString()), text()]).size, 1)
  checks.check('every character has a note', unexplained(fresh.doc).length, 0)
} catch (error) {
  checks.check('no errors', error, 'none')
  console.log(server.output.slice(-1500))
}
checks.finish()
