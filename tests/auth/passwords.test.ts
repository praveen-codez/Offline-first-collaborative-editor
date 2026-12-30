import { describe, expect, it } from 'vitest'
import { checkPassword, hashPassword, whyNot } from '../../server/auth/passwords.ts'

describe('storing a password', () => {
  it('accepts the right one and nothing else', async () => {
    const stored = await hashPassword('correct horse battery')
    expect(await checkPassword('correct horse battery', stored)).toBe(true)
    expect(await checkPassword('correct horse batterz', stored)).toBe(false)
    expect(await checkPassword('', stored)).toBe(false)
  })
  it('names its method, and never stores the same thing twice', async () => {
    const [one, two] = await Promise.all([hashPassword('correct horse battery'), hashPassword('correct horse battery')])
    expect(one).toMatch(/^scrypt\$14\$8\$5\$[\w-]{22}\$[\w-]{43}$/)
    expect(one).not.toBe(two)
    expect(one).not.toContain('horse')
  })
  it('reads the cost from what is stored, so that it can be raised later', async () => {
    const cheap = await hashPassword('correct horse battery', { log2N: 10, r: 8, p: 1 })
    expect(cheap).toMatch(/^scrypt\$10\$8\$1\$/)
    expect(await checkPassword('correct horse battery', cheap)).toBe(true)
  })
  it('says no when there is no account or the stored text is broken', async () => {
    for (const stored of [null, '', 'scrypt$14$8$5$abc', 'md5$abc$def', 'scrypt$14$8$5$$', 'scrypt$99$8$5$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA']) {
      expect(await checkPassword('correct horse battery', stored)).toBe(false)
    }
  })
  it('does the same slow work for a name that does not exist', async () => {
    const stored = await hashPassword('correct horse battery')
    const time = async (against: string | null) => {
      const start = performance.now()
      await checkPassword('some other password', against)
      return performance.now() - start
    }
    await time(null)
    const [known, unknown] = [await time(stored), await time(null)]
    expect(unknown).toBeGreaterThan(known / 4)
  })
  it('takes the same letters typed on another keyboard', async () => {
    // "é" as one character, and as an "e" followed by an accent.
    expect(await checkPassword('un cafe\u0301 au lait', await hashPassword('un caf\u00e9 au lait'))).toBe(true)
  })
})

describe('choosing a password', () => {
  const why = (password: string) => whyNot(password, ['kavitha', 'kavitha.r@example.com'])
  it('allows long ones of any kind, spaces included', () => {
    for (const fine of ['correct horse battery', 'kavitha likes the rain', 'தமிழ் எழுத்து அழகு', 'xK9#mQ2$vL7!', 'my passwords are safe']) expect([fine, why(fine)]).toEqual([fine, null])
  })
  it('wants 12 characters, and stops at 200', () => {
    expect(why('elevenchars')).toBe('short')
    expect(why('a mix of 12!')).toBe(null)
    expect(why('👍🏽👍🏽👍🏽')).toBe('short') // six characters, though JavaScript counts twelve
    expect(why('many words '.repeat(18))).toBe(null)
    expect(why('many words '.repeat(19))).toBe('long')
  })
  it('refuses what is guessed first, also with something added', () => {
    for (const bad of ['password1234', 'P@ssw0rd2026!', 'qwertyuiop123', 'aaaaaaaaaaaa', '123456789012', 'abcdefghijkl', 'iloveyou2025', '1q2w3e4r5t6y', 'Welcome12345', 'passwordpassword', '121212121212']) {
      expect([bad, why(bad)]).toEqual([bad, 'common'])
    }
  })
  it('refuses the name or email address of the person', () => {
    for (const bad of ['kavithakavitha', 'Kavitha12345', 'kavitha.r@example.com', 'kavitha.r2026']) expect([bad, why(bad)]).toEqual([bad, 'personal'])
  })
})
