// What only the owner of a document can do, tested against the server itself: having it to themselves, giving it
// away, deleting it and bringing it back.
import { createKey, createOwnerKey, exportPrivate } from '../../core/owner.ts'
import { Checks, LocalServer, until } from './local.ts'
import { visitors, type Joined } from './visitor.ts'

const checks = new Checks()
const check = checks.check.bind(checks)
const roleOf = (person: Joined) => person.got.state?.you.role
const is = (person: Joined, role: string) => until(`${person.name} to be ${role}, not ${roleOf(person)}`, () => roleOf(person) === role)

/** Documents from before the accounts were written again. */
async function oldDocuments(): Promise<void> {
  const [owned, never, room] = [await createOwnerKey(), await createOwnerKey(), await createKey()]
  const server = new LocalServer(8838, 'tests/server/old-room.ts', {
    OLD_OWNED: owned.docId, OLD_KEY: owned.pub, OLD_ROOM_KEY: btoa(JSON.stringify({ priv: await exportPrivate(room.priv), pub: room.pub })),
  })
  await server.start()
  try {
    const { join, member, guest, own } = visitors(server, owned)
    const [praveenCookie, guestCookie] = [await member('Praveen'), await guest('Asha')]
    const praveen = join(praveenCookie, 'Praveen')
    const asha = join(guestCookie, 'Asha')
    await Promise.all([is(praveen, 'waiting'), is(asha, 'waiting')])
    check('an old document with an owner is closed to everyone', `${asha.got.content} ${praveen.got.content}`, '0 0')
    await own(praveen)
    praveen.text.insert(0, 'mine')
    await is(asha, 'guest-refused')
    check('until the owner shows the key', praveen.got.state!.owner?.name, 'Praveen')
    check('the room kept its key', praveen.got.state!.roomKey, room.pub)

    const other = visitors(server, never)
    const [one, two] = [other.join(guestCookie, 'Asha'), other.join(await guest('Ravi'), 'Ravi')]
    await Promise.all([is(one, 'editor'), is(two, 'editor')])
    one.text.insert(0, 'open')
    await two.has('open')
    check('one that never had an owner stays open', two.text.toString(), 'open')
    for (const person of [praveen, asha, one, two]) person.sync.disconnect()
  } finally {
    server.stop()
  }
}

try {
  await Promise.all([oldDocuments()])
} catch (error) {
  check('no errors', error instanceof Error ? error.stack : error, 'none')
}
checks.finish()
