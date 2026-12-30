import { beforeEach, describe, expect, it } from 'vitest'
import { Limits, networkOf } from '../../server/auth/limits.ts'
import { memorySql } from './sql.ts'

const MINUTE = 60_000
const three = { most: 3, wait: 15 * MINUTE }
let now: number
let limits: Limits
beforeEach(() => {
  now = 1_000_000
  limits = new Limits(memorySql(), () => now)
})

describe('counting tries', () => {
  it('allows as many as it says, then none until the wait is over', () => {
    expect([1, 2, 3, 4].map(() => limits.take([['asha', three]]))).toEqual([true, true, true, false])
    now += 15 * MINUTE - 1
    expect(limits.take([['asha', three]])).toBe(false)
    now += 1
    expect(limits.take([['asha', three]])).toBe(true)
  })
  it('waits from the last try that counted, not from the first', () => {
    limits.take([['asha', three]])
    limits.take([['asha', three]])
    now += 14 * MINUTE
    limits.take([['asha', three]])
    now += 14 * MINUTE
    expect(limits.take([['asha', three]])).toBe(false)
  })
  it('does not make the wait longer for trying while locked', () => {
    for (let i = 0; i < 3; i++) limits.take([['asha', three]])
    now += 14 * MINUTE
    limits.take([['asha', three]])
    now += MINUTE
    expect(limits.take([['asha', three]])).toBe(true)
  })
  it('keeps names apart', () => {
    for (let i = 0; i < 4; i++) limits.take([['asha', three]])
    expect(limits.take([['ravi', three]])).toBe(true)
  })
  it('counts nothing at all if one of several limits is reached', () => {
    for (let i = 0; i < 3; i++) limits.take([['here', three]])
    for (let i = 0; i < 5; i++) expect(limits.take([['everyone', three], ['here', three]])).toBe(false)
    expect([1, 2, 3, 4].map(() => limits.take([['everyone', three]]))).toEqual([true, true, true, false])
  })
  it('forgets a name that got in, and gives one try back to the others', () => {
    for (let i = 0; i < 3; i++) limits.take([['asha here', three], ['here', three]])
    limits.forget('asha here')
    limits.giveBack('here')
    expect([1, 2, 3, 4].map(() => limits.take([['asha here', three]]))).toEqual([true, true, true, false])
    expect([1, 2].map(() => limits.take([['here', three]]))).toEqual([true, false])
    limits.giveBack('never seen')
  })
  it('clears away what is over, and only that', () => {
    const sql = memorySql()
    const own = new Limits(sql, () => now)
    own.take([['old', three]])
    now += 10 * MINUTE
    own.take([['new', three]])
    now += 5 * MINUTE
    own.clean()
    expect(sql.exec('SELECT key FROM tries').toArray()).toEqual([{ key: 'new' }])
  })
})

describe('the network an address belongs to', () => {
  it('keeps an IPv4 address as it is', () => {
    expect(networkOf('203.0.113.7')).toBe('203.0.113.7')
    expect(networkOf('::ffff:203.0.113.7')).toBe('203.0.113.7')
  })
  it('takes the first half of an IPv6 address: one home has all of the second half', () => {
    expect(networkOf('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64')
    expect(networkOf('2001:0DB8:0001:0002::1')).toBe('2001:db8:1:2::/64')
    expect(networkOf('2001:db8::1')).toBe('2001:db8:0:0::/64')
    expect(networkOf('::1')).toBe('0:0:0:0::/64')
  })
  it('puts everyone without an address together', () => {
    expect(networkOf(null)).toBe('unknown')
    expect(networkOf('')).toBe('unknown')
  })
})
