import { beforeEach, describe, expect, it } from 'vitest'
import { AccountStore, type Browser } from '../../server/auth/accounts.ts'
import { memorySql } from './sql.ts'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const horse = 'correct horse battery'
const asha: { username: string; password: string; email: string | null } = { username: 'Asha', password: horse, email: null }

let now: number
let ended: string[]
let sql: ReturnType<typeof memorySql>
let store: AccountStore
beforeEach(() => {
  now = 1_000_000_000
  ended = []
  sql = memorySql()
  store = new AccountStore(sql, (session, documents) => void ended.push(`${session}:${documents.join()}`), () => now, { log2N: 10, r: 8, p: 1 }) // cheap, as these tests are about the rules
})

const from = (network: string, token: string | null = null): Browser => ({ network, device: 'Edge on Windows', token })
const home = from('home')
const got = <T extends object>(result: T | string): T => {
  if (typeof result === 'string') throw new Error(`refused: ${result}`)
  return result
}
const signUp = async (fields: Partial<typeof asha> = {}, browser = home) => got(await store.signUp({ ...asha, ...fields }, browser))
const userOf = (token: string) => store.who(token)?.user
const infoOf = (token: string) => store.infoOf(token)!
const googleAs = (sub: string, email: string, browser = home) => store.google({ sub, name: 'Asha K', email }, browser)

describe('guests and sessions', () => {
  it('a guest is known by a token, and only a hash of it is stored', () => {
    const { token } = got(store.addGuest('Asha', home))
    expect(userOf(token)).toMatchObject({ name: 'Asha', guest: true, email: null })
    expect(JSON.stringify(sql.exec('SELECT * FROM sessions').toArray())).not.toContain(token)
    expect(store.who('made up')).toBe(null)
  })
  it('a session lasts 180 days after it was last used', () => {
    const { token } = got(store.addGuest('Asha', home))
    now += 170 * DAY
    expect(userOf(token)).toBeTruthy()
    now += 170 * DAY
    expect(userOf(token)).toBeTruthy()
    now += 181 * DAY
    expect(store.who(token)).toBe(null)
  })
  it('one network can make sixty people in an hour, guests and accounts together', async () => {
    for (let i = 0; i < 59; i++) got(store.addGuest('Someone', home))
    await signUp()
    expect(store.addGuest('One more', home)).toBe('many')
    expect(await store.signUp({ ...asha, username: 'ravi' }, home)).toBe('many')
    expect(store.addGuest('Neighbour', from('elsewhere'))).not.toBe('many')
  })
  it('the clean-up removes guests without a session, and never an account', async () => {
    got(store.addGuest('Passer-by', home))
    const { token } = await signUp()
    got(googleAs('g1', 'ravi@example.com'))
    store.signOut(token)
    now += 200 * DAY
    store.clean()
    expect(sql.exec('SELECT name FROM people ORDER BY name').toArray().map(({ name }) => name)).toEqual(['Asha', 'Asha K'])
    expect(sql.exec('SELECT * FROM sessions').toArray()).toEqual([])
  })
})

describe('a password account', () => {
  it('signs up, out and in again', async () => {
    const { token, codes } = await signUp({ email: ' Asha@Example.com ' })
    expect(codes).toHaveLength(8)
    const user = userOf(token)!
    expect(user).toMatchObject({ name: 'Asha', username: 'asha', guest: false, email: null }) // the address is not proven, so others never get it
    expect(infoOf(token)).toMatchObject({ username: 'asha', email: 'asha@example.com', google: null, password: true, codes: 8 })
    store.signOut(token)
    expect(store.who(token)).toBe(null)
    for (const login of ['ASHA', 'asha@example.com']) expect(userOf(got(await store.signIn(login, horse, home)).token)?.id).toBe(user.id)
  })
  it('refuses names and addresses that are bad or taken', async () => {
    await signUp({ email: 'asha@example.com' })
    const attempt = (username: string, email: string | null = null, password = horse) => store.signUp({ username, password, email }, home)
    expect(await attempt('ASHA')).toBe('taken')
    expect(await attempt('a b')).toBe('username')
    expect(await attempt('ravi', 'not an address')).toBe('email')
    expect(await attempt('ravi', 'ASHA@example.com')).toBe('email-taken')
    expect(await attempt('ravi', null, 'short')).toBe('short')
    expect(await attempt('ravindran', 'ravi.k@example.com', 'ravi.k@example.com')).toBe('personal')
  })
  it('two people who want the same name at the same moment do not both get it', async () => {
    const results = await Promise.all([store.signUp(asha, home), store.signUp(asha, home)])
    expect(results.filter((result) => result === 'taken')).toHaveLength(1)
  })
  it('remembers which guest signed in, and ends that guest\'s session', async () => {
    const guest = got(store.addGuest('Visitor', home))
    const { id } = userOf(guest.token)!
    const { token } = await signUp({}, from('home', guest.token))
    expect(userOf(token)?.was).toBe(id)
    expect(store.who(guest.token)).toBe(null)
  })
})

describe('guessing', () => {
  it('answers the same for a wrong password and an unknown name, and locks both', async () => {
    await signUp()
    for (const login of ['asha', 'nobody']) {
      for (let i = 0; i < 5; i++) expect(await store.signIn(login, 'wrong horse battery', from('thief'))).toBe('wrong')
      expect(await store.signIn(login, horse, from('thief'))).toBe('locked')
    }
    expect(await store.signIn('asha', horse, home)).toMatchObject({}) // elsewhere they still get in
    now += 15 * MINUTE
    expect(await store.signIn('asha', horse, from('thief'))).toMatchObject({})
  })
  it('counts guesses made at the same moment', async () => {
    await signUp()
    const results = await Promise.all(Array.from({ length: 12 }, () => store.signIn('asha', 'wrong horse battery', from('thief'))))
    expect(results.filter((result) => result === 'wrong')).toHaveLength(5)
  })
  it('stops one network that tries a different name each time', async () => {
    const results = await Promise.all(Array.from({ length: 32 }, (_, i) => store.signIn(`person${i}`, horse, from('thief'))))
    expect(results.filter((result) => result === 'locked')).toHaveLength(2)
  })
  it('does not count the right password against the people of one Wi-Fi', async () => {
    await signUp()
    for (let i = 0; i < 31; i++) got(await store.signIn('asha', horse, home))
  })
  it('one name with both ways to write it has one count', async () => {
    await signUp({ email: 'asha@example.com' })
    for (let i = 0; i < 5; i++) await store.signIn(i % 2 ? 'asha' : 'asha@example.com', 'wrong horse battery', from('thief'))
    expect(await store.signIn('asha', horse, from('thief'))).toBe('locked')
  })
})

describe('recovery codes', () => {
  it('replace a forgotten password once each, and sign everyone out', async () => {
    const { token, codes } = await signUp()
    store.visited(store.who(token)!.session, 'doc1')
    expect(await store.recover('asha', codes[0]!.toLowerCase(), 'a new battery horse', home)).toBe('done')
    expect(store.who(token)).toBe(null)
    expect(ended).toHaveLength(1)
    expect(await store.signIn('asha', horse, home)).toBe('wrong')
    const again = got(await store.signIn('asha', 'a new battery horse', home))
    expect(infoOf(again.token).codes).toBe(7)
    expect(await store.recover('asha', codes[0]!, horse, home)).toBe('wrong')
  })
  it('a password that is refused does not use up the code', async () => {
    const { codes } = await signUp()
    expect(await store.recover('asha', codes[0]!, 'short', home)).toBe('short')
    expect(await store.recover('asha', codes[0]!, 'a new battery horse', home)).toBe('done')
  })
  it('a password made of the account details is refused, only to someone with a code', async () => {
    const { codes } = await signUp({ email: 'quillfeather@example.com' })
    expect(await store.recover('asha', 'wrong', 'quillfeather@example.com', home)).toBe('wrong')
    expect(await store.recover('asha', codes[0]!, 'quillfeather@example.com', home)).toBe('personal')
    expect(await store.recover('asha', codes[0]!, 'a new battery horse', home)).toBe('done')
  })
  it('used twice at the same moment, one of them works', async () => {
    const { codes } = await signUp()
    const results = await Promise.all(['the first new battery', 'the second new battery'].map((password) => store.recover('asha', codes[0]!, password, home)))
    expect(results.sort()).toEqual(['done', 'wrong'])
  })
  it('belong to one account, are limited, and say nothing about names', async () => {
    const { codes } = await signUp()
    await signUp({ username: 'ravi' })
    for (const login of ['ravi', 'nobody']) {
      for (let i = 0; i < 5; i++) expect(await store.recover(login, codes[0]!, 'a new battery horse', from('thief'))).toBe('wrong')
      expect(await store.recover(login, codes[0]!, 'a new battery horse', from('thief'))).toBe('locked')
    }
  })
  it('new ones replace the old ones', async () => {
    const { token, codes } = await signUp()
    const fresh = got(await store.renewCodes(token, horse, home))
    expect(await store.recover('asha', codes[0]!, 'a new battery horse', home)).toBe('wrong')
    expect(await store.recover('asha', fresh.codes[0]!, 'a new battery horse', home)).toBe('done')
  })
})

describe('changing an account', () => {
  it('needs the current password, even right after signing in', async () => {
    const { token } = await signUp()
    expect(await store.setPassword(token, { password: 'a new battery horse' }, null, home)).toBe('proof')
    expect(await store.setPassword(token, { password: 'a new battery horse' }, 'wrong horse battery', home)).toBe('wrong')
    expect(await store.setEmail(token, 'asha@example.com', null, home)).toBe('proof')
    expect(await store.renewCodes(token, null, home)).toBe('proof')
  })
  it('a stolen session cannot be used to guess the password', async () => {
    const { token } = await signUp()
    for (let i = 0; i < 5; i++) expect(await store.renewCodes(token, 'wrong horse battery', home)).toBe('wrong')
    expect(await store.renewCodes(token, horse, home)).toBe('locked')
  })
  it('a new password ends every other session, and keeps this one', async () => {
    const { token } = await signUp()
    const other = got(await store.signIn('asha', horse, from('phone')))
    const otherSession = store.who(other.token)!.session
    store.visited(otherSession, 'doc1')
    store.visited(otherSession, 'doc2')
    expect(await store.setPassword(token, { password: 'a new battery horse' }, horse, home)).toBe('done')
    expect(userOf(token)).toBeTruthy()
    expect(store.who(other.token)).toBe(null)
    expect(ended).toEqual([`${otherSession}:doc1,doc2`])
  })
  it('changes the name and the email address', async () => {
    const { token } = await signUp()
    expect(store.rename(token, 'Asha Kumar')?.name).toBe('Asha Kumar')
    expect(await store.setEmail(token, 'Asha@example.com', horse, home)).toBe('done')
    expect(infoOf(token).email).toBe('asha@example.com')
    expect(await store.setEmail(token, null, horse, home)).toBe('done')
    expect(infoOf(token).email).toBe(null)
  })
  it('a guest and a stranger have no account to change', async () => {
    const { token } = got(store.addGuest('Visitor', home))
    for (const who of [token, 'made up']) {
      expect(store.infoOf(who)).toBe(null)
      expect(await store.setPassword(who, { username: 'visitor', password: horse }, null, home)).toBe('signed-out')
    }
  })
})

describe('usernames', () => {
  it('an account made with Google can choose one, without a password', async () => {
    const token = tokenOf(got(googleAs('g1', 'asha@example.com')))
    now += DAY // a visit to Google long ago: a username alone signs nobody in, so no proof is needed
    expect(await store.setUsername(token, ' Asha_K ', null, home)).toBe('done')
    expect(infoOf(token).username).toBe('asha_k')
    expect(userOf(token)?.username).toBe('asha_k')
    expect(await store.signIn('asha_k', horse, home)).toBe('wrong') // there is still no password
  })
  it('a username has to be allowed and free', async () => {
    await signUp()
    const token = tokenOf(got(googleAs('g1', 'ravi@example.com')))
    expect(await store.setUsername(token, 'a b', null, home)).toBe('username')
    expect(await store.setUsername(token, 'ravi@example.com', null, home)).toBe('username')
    expect(await store.setUsername(token, 'ASHA', null, home)).toBe('taken')
  })
  it('changing the one you sign in with needs the current password', async () => {
    const { token } = await signUp()
    expect(await store.setUsername(token, 'asha2', null, home)).toBe('proof')
    expect(await store.setUsername(token, 'asha2', 'wrong horse battery', home)).toBe('wrong')
    expect(await store.setUsername(token, 'asha2', horse, home)).toBe('done')
    expect(got(await store.signIn('asha2', horse, home))).toHaveProperty('token')
    expect(await store.signIn('asha', horse, home)).toBe('wrong')
    expect(await store.setUsername(token, 'asha2', horse, home)).toBe('done') // the same again changes nothing
  })
  it('a name given up is kept from others, and its owner can take it back', async () => {
    const { token } = await signUp()
    expect(await store.setUsername(token, 'asha2', horse, home)).toBe('done')
    expect(await store.signUp({ ...asha, username: 'asha', password: 'another horse battery' }, home)).toBe('taken')
    const other = tokenOf(got(googleAs('g1', 'ravi@example.com')))
    expect(await store.setUsername(other, 'asha', null, home)).toBe('taken')
    expect(store.accountFor('asha')).toBe(null)
    expect(await store.setUsername(token, 'asha', horse, home)).toBe('done')
  })
  it('can be changed three times, then after 30 days', async () => {
    const token = tokenOf(got(googleAs('g1', 'asha@example.com')))
    for (const name of ['first', 'second', 'third', 'fourth']) expect(await store.setUsername(token, name, null, home)).toBe('done')
    expect(await store.setUsername(token, 'fifth', null, home)).toBe('renamed')
    now += 31 * DAY
    expect(await store.setUsername(token, 'fifth', null, home)).toBe('done')
  })
  it('tells a member whether one is free', async () => {
    await signUp()
    const token = tokenOf(got(googleAs('g1', 'ravi@example.com')))
    expect(store.checkUsername(token, 'Asha')).toEqual({ free: false })
    expect(store.checkUsername(token, 'ravi')).toEqual({ free: true })
    expect(store.checkUsername('made up', 'ravi')).toBe('signed-out')
  })
  it('guests and strangers have none to change', async () => {
    const { token } = got(store.addGuest('Visitor', home))
    for (const who of [token, 'made up']) expect(await store.setUsername(who, 'visitor', null, home)).toBe('signed-out')
  })
  it('a new account from Google is told apart from one that signed in before', () => {
    expect(got(googleAs('g1', 'asha@example.com'))).toHaveProperty('made', true)
    expect(got(googleAs('g1', 'asha@example.com'))).not.toHaveProperty('made')
  })
})

describe('colour', () => {
  it('is kept, and can be given up', async () => {
    const { token } = await signUp()
    expect(store.setInk(token, 4)).toBe('done')
    expect(userOf(token)?.ink).toBe(4)
    expect(store.setInk(token, 10)).toBe('bad')
    expect(store.setInk(token, null)).toBe('done')
    expect(userOf(token)?.ink).toBeUndefined()
  })
})

describe('deleting an account', () => {
  it('needs the username and the password, and keeps the username reserved', async () => {
    const { token } = await signUp()
    const id = userOf(token)!.id
    store.indexDocument('d1', 'Plan', 'asha', [{ who: id, owns: true, role: null }])
    expect(infoOf(token).owned).toEqual([{ document: 'd1', title: 'Plan' }])
    expect(await store.mayDelete(token, 'someone', horse, home)).toBe('bad')
    expect(await store.mayDelete(token, 'asha', null, home)).toBe('proof')
    expect(await store.mayDelete(token, 'Asha', horse, home)).toEqual({ person: id })
    store.remove(id)
    expect(userOf(token)).toBeUndefined()
    expect(await store.signUp({ ...asha }, home)).toBe('taken')
  })
})

describe('looking after an account', () => {
  it('tells a device about a later sign-in, until it says it was them', async () => {
    const { token } = await signUp()
    now += MINUTE
    got(await store.signIn('asha', horse, { ...from('phone'), device: 'Safari on iPhone' }))
    expect(store.alertsFor(token).signIn?.device).toBe('Safari on iPhone')
    now += MINUTE
    store.sawSignIns(token)
    expect(store.alertsFor(token).signIn).toBe(null)
    expect(infoOf(token).events.map(({ what }) => what)).toEqual(['signed-in', 'signed-in'])
  })
  it('signs out devices left unused for as long as they chose', async () => {
    const { token } = await signUp()
    expect(store.setIdle(token, 8)).toBe('bad')
    expect(store.setIdle(token, 7)).toBe('done')
    now += 8 * DAY
    expect(store.who(token)).toBe(null)
  })
  it('deletes after 30 days, unless cancelled', async () => {
    const { token } = await signUp()
    store.scheduleDeletion(token)
    expect(store.dueDeletions()).toEqual([])
    expect(store.keepAccount(token)).toBe('done')
    store.scheduleDeletion(token)
    now += 31 * DAY
    expect(store.dueDeletions()).toHaveLength(1)
  })
})

describe('invitations', () => {
  it('find the account of a username, or of an address that Google proved', async () => {
    const { token } = await signUp({ email: 'typed@example.com' })
    const google = tokenOf(got(googleAs('g1', 'ravi@example.com')))
    const ids = [userOf(token)!.id, userOf(google)!.id]
    expect(store.accountFor('ASHA')).toEqual(ids[0])
    expect(store.accountFor('ravi@example.com')).toEqual(ids[1])
    expect(store.accountFor('typed@example.com')).toBe(null) // anyone could have typed it
    expect(store.accountFor('nobody')).toBe(null)
  })
  it('never find a guest', () => {
    got(store.addGuest('asha', home))
    expect(store.accountFor('asha')).toBe(null)
  })
})

describe('devices', () => {
  it('lists the sessions, and ends one or all others', async () => {
    const { token } = await signUp()
    now += MINUTE
    const phone = got(await store.signIn('asha', horse, { ...from('phone'), device: 'Safari on iPhone' }))
    now += MINUTE
    got(await store.signIn('asha', horse, home))
    expect(infoOf(token).sessions.map(({ device, current }) => [device, current])).toEqual([['Edge on Windows', false], ['Safari on iPhone', false], ['Edge on Windows', true]])
    store.endSession(token, store.who(phone.token)!.session)
    expect(store.who(phone.token)).toBe(null)
    store.endOthers(token)
    expect(infoOf(token).sessions).toHaveLength(1)
    expect(userOf(token)).toBeTruthy()
  })
  it('nobody can end a session of someone else', async () => {
    const [one, two] = [await signUp(), await signUp({ username: 'ravi' })]
    store.endSession(one.token, store.who(two.token)!.session)
    expect(userOf(two.token)).toBeTruthy()
  })
})

describe('Google', () => {
  it('knows the same person again, whatever their address is now', () => {
    const one = got(googleAs('g1', 'asha@example.com'))
    expect(userOf(tokenOf(one))).toMatchObject({ name: 'Asha K', email: 'asha@example.com', guest: false })
    const two = got(googleAs('g1', 'new@example.com'))
    expect(userOf(tokenOf(two))?.id).toBe(userOf(tokenOf(one))?.id)
    expect(userOf(tokenOf(two))?.email).toBe('new@example.com')
  })
  it('never joins an account only because the address is the same', async () => {
    await signUp({ email: 'asha@example.com' }) // maybe not by the person who has that address
    const result = got(googleAs('g1', 'asha@example.com'))
    if (!('join' in result)) throw new Error('it signed in')
    expect(store.joinInfo(result.join)).toEqual({ username: 'asha', email: 'asha@example.com' })
    expect(await store.join(result.join, 'wrong horse battery', home)).toBe('wrong')
    const { token } = got(await store.join(result.join, horse, home))
    expect(infoOf(token)).toMatchObject({ username: 'asha', google: 'asha@example.com' })
    expect(store.joinInfo(result.join)).toBe(null)
  })
  it('"Not mine" makes another account, and takes the address from the first', async () => {
    const first = await signUp({ email: 'asha@example.com' })
    const result = got(googleAs('g1', 'asha@example.com'))
    if (!('join' in result)) throw new Error('it signed in')
    const { token } = got(store.keepApart(result.join, home))
    expect(userOf(token)?.id).not.toBe(userOf(first.token)?.id)
    expect(infoOf(first.token).email).toBe(null)
    expect(await store.signIn('asha@example.com', horse, home)).toBe('wrong')
    expect(store.keepApart(result.join, home)).toBe('signed-out')
  })
  it('gives ten minutes to decide', async () => {
    await signUp({ email: 'asha@example.com' })
    const result = got(googleAs('g1', 'asha@example.com')) as { join: string }
    now += 10 * MINUTE
    expect(store.joinInfo(result.join)).toBe(null)
  })
  it('counts as proof for ten minutes, so a first password can be added', async () => {
    const token = tokenOf(got(googleAs('g1', 'asha@example.com')))
    expect(await store.setPassword(token, { password: horse }, null, home)).toBe('username')
    const { codes } = got(await store.setPassword(token, { username: 'asha', password: horse }, null, home)) as { codes: string[] }
    expect(codes).toHaveLength(8)
    expect(userOf(got(await store.signIn('asha@example.com', horse, home)).token)?.email).toBe('asha@example.com')
    now += 10 * MINUTE
    expect(await store.setPassword(token, { password: 'a new battery horse' }, null, home)).toBe('proof')
  })
  it('can be added to a password account and taken away again, but never the last way in', async () => {
    const { token } = await signUp()
    expect(await store.allowLink(token, null, home)).toBe('proof')
    const { ticket } = got(await store.allowLink(token, horse, home))
    expect(store.linkGoogle(token, 'made up', { sub: 'g1', name: 'A', email: 'asha@example.com' })).toBe('proof')
    expect(store.linkGoogle(token, ticket, { sub: 'g1', name: 'A', email: 'asha@example.com' })).toBe('done')
    expect(store.linkGoogle(token, ticket, { sub: 'g1', name: 'A', email: 'asha@example.com' })).toBe('proof') // it works once
    expect(userOf(token)?.email).toBe('asha@example.com')
    expect(await store.unlinkGoogle(token, horse, home)).toBe('done')
    expect(infoOf(token).google).toBe(null)
    const only = tokenOf(got(googleAs('g2', 'ravi@example.com')))
    expect(await store.unlinkGoogle(only, null, home)).toBe('last-way')
  })
  it('a ticket to link belongs to one account, for ten minutes', async () => {
    const [one, two] = [await signUp(), await signUp({ username: 'ravi' })]
    const google = { sub: 'g1', name: 'A', email: 'asha@example.com' }
    expect(store.linkGoogle(two.token, got(await store.allowLink(one.token, horse, home)).ticket, google)).toBe('proof')
    const { ticket } = got(await store.allowLink(one.token, horse, home))
    now += 10 * MINUTE
    expect(store.linkGoogle(one.token, ticket, google)).toBe('proof')
  })
  it('one Google account signs in to one account', async () => {
    got(googleAs('g1', 'asha@example.com'))
    const { token } = await signUp()
    const { ticket } = got(await store.allowLink(token, horse, home))
    expect(store.linkGoogle(token, ticket, { sub: 'g1', name: 'A', email: 'asha@example.com' })).toBe('google-taken')
    expect(await store.signUp({ username: 'ravi', password: horse, email: 'asha@example.com' }, home)).toBe('email-taken')
  })
})

const tokenOf = (result: { token: string } | { join: string }): string => {
  if ('join' in result) throw new Error('asked to join')
  return result.token
}

describe('looking a name up to invite it', () => {
  it('ignores capitals, and ends after 30 names', async () => {
    const id = userOf((await signUp()).token)!.id
    expect(store.inviteLookup('owner', ' ASHA ')).toEqual({ account: id })
    expect(store.inviteLookup('owner', 'nobody')).toEqual({ account: null })
    for (let i = 0; i < 28; i++) store.inviteLookup('owner', 'nobody')
    expect(store.inviteLookup('owner', 'asha')).toBe('many')
    expect(store.inviteLookup('another', 'asha')).toEqual({ account: id })
  })
})

it('a share is told once, until it is opened or dismissed', async () => {
  const ravi = await signUp({ username: 'Ravi' })
  store.indexDocument('d1', 'Plan', 'Asha', [{ who: userOf(ravi.token)!.id, owns: false, role: 'editor' }])
  expect(store.alertsFor(ravi.token).shared).toEqual([{ document: 'd1', title: 'Plan', owner: 'Asha' }])
  store.sawShare(ravi.token, 'd1')
  expect(store.alertsFor(ravi.token).shared).toEqual([])
})
