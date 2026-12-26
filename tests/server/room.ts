// The server on its own: forwarding, refusing bad messages, surviving restarts and failed writes.
import { MessageType, pack, unpack } from '../../core/protocol.ts'
import { device, newDocId } from './device.ts'
import { Checks, LocalServer, until } from './local.ts'

const server = new LocalServer(8801, 'tests/server/failing-room.ts')
const checks = new Checks()
const saved = (d: { status: string }) => until('saved', () => d.status === 'saved')

/** Sends one raw message and reports how the server closes the connection. */
const closeCode = (message: string | Uint8Array<ArrayBuffer>) =>
  new Promise<number>((resolve) => {
    const socket = new WebSocket(server.socketUrl(newDocId()))
    const timer = setTimeout(() => { resolve(0); socket.close() }, 4000)
    socket.onopen = () => socket.send(message)
    socket.onclose = (event) => { clearTimeout(timer); resolve(event.code) }
  })

try {
  await server.start()

  const url = server.socketUrl(newDocId())
  const [asha, ravi, stranger] = [device(url, 'Asha'), device(url, 'Ravi'), device(server.socketUrl(newDocId()), 'Other')]
  for (const d of [asha, ravi, stranger]) d.sync.connect()
  await Promise.all([asha, ravi, stranger].map(saved))
  asha.text.insert(0, 'hello')
  await until('Ravi to receive it', () => ravi.text.toString() === 'hello')
  await new Promise((r) => setTimeout(r, 300))
  checks.check('another document hears nothing', stranger.text.toString(), '')

  // Where people are is passed on with a number for each connection, and never stored.
  const told: string[] = []
  const listen = (name: string) =>
    new Promise<WebSocket>((resolve) => {
      const socket = new WebSocket(url)
      socket.binaryType = 'arraybuffer'
      socket.onopen = () => resolve(socket)
      socket.onmessage = ({ data }) => {
        const { type, id, data: about } = unpack(data as ArrayBuffer)
        if (type === MessageType.presence) told.push(`${name} ${id > 0} ${new TextDecoder().decode(about)}`)
      }
    })
  const [one, two] = [await listen('one'), await listen('two')]
  one.send(pack(MessageType.presence, 0, new TextEncoder().encode('here')))
  one.send(pack(MessageType.presence, 0, new Uint8Array(32_001)))
  await until('presence to arrive', () => told.length > 0)
  one.close()
  await until('the goodbye to arrive', () => told.length > 1)
  checks.check('presence reaches only the others, and ends with the connection', told.join('; '), 'two true here; two true ')
  two.close()

  const damaged = pack(MessageType.change, 1, new Uint8Array([9, 9, 9]))
  const codes = await Promise.all([
    closeCode('text'),
    closeCode(new Uint8Array(4)),
    closeCode(new Uint8Array(16_000_001)),
    closeCode(damaged),
    closeCode(pack(MessageType.hello, 0, new Uint8Array([200]))),
  ])
  checks.check('text, short and oversized frames are refused', codes.slice(0, 3).join(), '1009,1009,1009')
  checks.check('damaged updates and hellos are refused', codes.slice(3).join(), '1007,1007')
  const pages = await Promise.all(['ws/short', `ws/${newDocId()}`].map((p) => fetch(server.site + p).then((r) => r.status)))
  checks.check('bad addresses and plain requests are refused', pages.join(), '404,426')

  // The room's writes fail twice. The browser must notice, try again, and lose nothing.
  const failUrl = server.socketUrl(newDocId())
  const writer = device(`${failUrl}?failSaves=0`, 'Asha')
  writer.sync.connect()
  await saved(writer)
  const breaker = new WebSocket(`${failUrl}?failSaves=2`)
  await new Promise((r) => (breaker.onopen = r))
  writer.text.insert(0, 'precious')
  await until('the failed write to be noticed', () => writer.status === 'offline')
  await saved(writer)
  breaker.close()

  // 520 separate changes: enough for one snapshot plus some changes after it.
  const longUrl = server.socketUrl(newDocId())
  const long = device(longUrl, 'Asha', { pause: 0 })
  long.sync.connect()
  await saved(long)
  for (let i = 0; i < 520; i++) {
    long.text.insert(0, 'x')
    long.sync.flush()
  }
  await saved(long)

  for (const d of [asha, ravi, stranger, writer, long]) d.sync.disconnect()
  server.stop()
  await server.start()

  const later = [device(url, 'Late'), device(failUrl, 'Late'), device(longUrl, 'Late')] as const
  for (const d of later) d.sync.connect()
  await Promise.all(later.map(saved))
  checks.check('text survives a restart', later[0].text.toString(), 'hello')
  checks.check('text survives failed writes and a restart', later[1].text.toString(), 'precious')
  checks.check('520 changes survive a restart', later[2].text.length, 520)
} catch (error) {
  checks.check('no errors', error, 'none')
  console.log(server.output.slice(-1500))
}
checks.finish()
