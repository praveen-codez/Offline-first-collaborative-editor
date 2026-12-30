// Merge requests and Protect main, tested against the server itself.
import { MergePreview } from '../../core/merge.ts'
import { createOwnerKey } from '../../core/owner.ts'
import { Checks, LocalServer, until } from './local.ts'
import { visitors, type Joined } from './visitor.ts'

const server = new LocalServer(8822)
const checks = new Checks()
const check = checks.check.bind(checks)
const key = await createOwnerKey()
const { guest, member, join, give, claim } = visitors(server, key)
const pause = (ms = 300) => new Promise((r) => setTimeout(r, ms))
const requests = (person: Joined) => person.got.state!.requests.map(({ n, state, by, message, answer }) => `${n} ${state} ${by}: ${message}${answer && ` (${answer})`}`).join(' | ')
const become = (person: Joined, state: string) => until(`request to be ${state}`, () => person.got.state!.requests.at(-1)?.state === state)

try {
  await server.start()
  const cookies = { owner: await member('Owner'), asha: await guest('Asha'), ravi: await guest('Ravi') }
  const owner = join(cookies.owner, 'Owner')
  await owner.ready()
  await claim(owner)
  owner.text.insert(0, 'five red boats')
  const [asha, ravi] = [join(cookies.asha, 'Asha'), join(cookies.ravi, 'Ravi')]
  await Promise.all([asha, ravi].map((person) => person.has('five red boats')))

  // Protect main.
  asha.sync.ask({ ask: 'protect', on: true })
  await pause()
  check('only the owner can protect main', owner.got.state!.protectedMain, false)
  owner.sync.ask({ ask: 'protect', on: true })
  await until('it to be protected', () => asha.got.state!.protectedMain)
  asha.text.insert(0, 'HACK ')
  asha.presence.select({ anchor: 1, head: 1 })
  await until('the refusal', () => asha.got.state!.you.review === 'pending')
  check('an editor cannot change it, and the text waits for the owner', `${owner.text} / ${owner.got.state!.proposals.map(({ name, branch }) => name + branch)}`, 'five red boats / Asha')
  const drawn = [...ravi.presence.others.values()].find(({ name }) => name === 'Asha')
  check('nor draw letters into it', JSON.stringify(drawn?.added), '[]')
  owner.text.insert(14, '!')
  await ravi.has('five red boats!')
  check('the owner still can', ravi.text.toString(), 'five red boats!')
  await give(owner, 'Ravi', 'coowner')
  ravi.text.insert(15, '!')
  await owner.has('five red boats!!')
  check('and so can a co-owner', owner.text.toString(), 'five red boats!!')
  await give(owner, 'Ravi', null)

  // The editor goes on, on a branch, although their change to main still waits.
  const made = JSON.parse(await asha.ask({ ask: 'branch', name: 'Plan B' })) as { branched: string }
  const id = made.branched
  const there = join(cookies.asha, 'Asha', id)
  await there.has('five red boats!!')
  await there.ready()
  check('it starts from main as it is, without what was refused', `${there.text} ${there.got.state!.you.review}`, 'five red boats!! null')
  there.text.insert(0, 'All ')
  const raviThere = join(cookies.ravi, 'Ravi', id)
  await raviThere.has('All five red boats!!')

  // Asking.
  asha.sync.ask({ ask: 'request', message: 'main has no parent' })
  there.sync.ask({ ask: 'request', message: '  Adds \n All ' })
  await until('the request', () => owner.got.state!.requests.length > 0)
  there.sync.ask({ ask: 'request', message: 'again' })
  await pause()
  check('a branch has one open request, and main none', requests(owner), '1 open Asha: Adds All')
  check('everyone knows whose it is', [there, raviThere].map(({ got }) => got.state!.requests[0]!.yours).join(), 'true,false')
  raviThere.sync.ask({ ask: 'withdraw', n: 1 })
  raviThere.sync.ask({ ask: 'decline', n: 1, reason: 'mine' })
  there.sync.ask({ ask: 'decline', n: 1, reason: 'mine' })
  there.sync.ask({ ask: 'merged', id, close: true })
  await pause()
  check('others cannot decide, nor say that it was merged', `${requests(owner)} ${owner.got.state!.branches[0]!.closed}`, '1 open Asha: Adds All false')
  check('the server checks what was merged', JSON.stringify(there.got.answers.at(-1)), `{"unmerged":"${id}"}`)
  owner.sync.ask({ ask: 'decline', n: 1, reason: 'Not yet' })
  await become(there, 'declined')
  check('a reason is passed on', requests(there), '1 declined Asha: Adds All (Not yet)')
  there.sync.ask({ ask: 'request', message: 'Better now' })
  await become(there, 'open')
  there.sync.ask({ ask: 'withdraw', n: 2 })
  await become(owner, 'withdrawn')
  there.sync.ask({ ask: 'request', message: 'Really' })
  await become(owner, 'open')

  // Merging, with something typed on the branch after it was fetched.
  const merge = async () => {
    owner.got.source = null
    owner.sync.ask({ ask: 'fetch', id })
    await until('the branch', () => !!owner.got.source)
    return new MergePreview({ into: owner.recorder, docId: key.docId, from: { id, name: 'Plan B' }, source: owner.got.source! })
  }
  const early = await merge()
  there.text.insert(there.text.length, ' Late')
  await raviThere.has('All five red boats!! Late')
  early.finish()
  check('text typed at the last moment keeps the branch open', await owner.ask({ ask: 'merged', id, close: true }), `{"unmerged":"${id}"}`)
  check('and the request too', `${requests(owner).split(' | ')[2]} ${owner.got.state!.branches[0]!.closed}`, '3 open Asha: Really false')
  const rest = await merge()
  rest.finish()
  owner.sync.flush()
  owner.sync.ask({ ask: 'merged', id, close: true })
  await become(there, 'merged')
  check('merged for real, the branch is closed', `${there.got.state!.branches[0]!.closed} ${there.got.state!.requests.at(-1)!.decidedBy}`, 'true Owner')
  await ravi.has('All five red boats!! Late')
  check('and the text is on the protected main', ravi.text.toString(), 'All five red boats!! Late')
  there.sync.ask({ ask: 'request', message: 'closed' })
  await pause()
  check('nobody can ask for a closed branch', owner.got.state!.requests.length, 3)

  // Closing withdraws, people without access see nothing, and it all survives a restart.
  const second = (JSON.parse(await ravi.ask({ ask: 'branch', name: 'Second' })) as { branched: string }).branched
  const raviSecond = join(cookies.ravi, 'Ravi', second)
  await raviSecond.ready()
  raviSecond.sync.ask({ ask: 'request', message: 'Mine' })
  await become(owner, 'open')
  await give(owner, 'Asha', 'blocked')
  await pause()
  check('a blocked person sees no requests', asha.got.state!.requests.length, 0)
  const everyone = [owner, ravi, raviSecond]
  for (const person of [...everyone, asha, there, raviThere]) person.sync.disconnect()
  server.stop()
  await server.start()
  for (const person of everyone) person.sync.connect()
  await Promise.all(everyone.map((person) => person.ready()))
  check('requests and the rule survive a restart', `${requests(owner)} ${ravi.got.state!.protectedMain}`, '1 declined Asha: Adds All (Not yet) | 2 withdrawn Asha: Better now | 3 merged Asha: Really | 4 open Ravi: Mine true')
  raviSecond.sync.ask({ ask: 'close', id: second, closed: true })
  await become(owner, 'withdrawn')
  check('closing a branch withdraws its request', requests(owner).split(' | ')[3], '4 withdrawn Ravi: Mine')
  owner.sync.ask({ ask: 'protect', on: false })
  await until('it to be open again', () => !ravi.got.state!.protectedMain)
  ravi.text.insert(0, 'We: ')
  await owner.has('We: All five red boats!! Late')
  check('without the rule, editors change main again', owner.text.toString(), 'We: All five red boats!! Late')
  for (const person of everyone) person.sync.disconnect()
} catch (error) {
  check('no errors', error instanceof Error ? error.stack : error, 'none')
  console.log(server.output.slice(-1500))
}
checks.finish()
