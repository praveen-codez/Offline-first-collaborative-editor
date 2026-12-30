import { expect, it } from 'vitest'
import { hashCode, newCodes, readCode } from '../../server/auth/codes.ts'

it('makes eight different codes that are easy to copy by hand', () => {
  const codes = newCodes()
  expect(codes).toHaveLength(8)
  expect(new Set([...codes, ...newCodes()]).size).toBe(16)
  // Without I, L, O and U, which look like other letters.
  for (const code of codes) expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/)
})
it('uses every letter, so no part of a code is weaker than it looks', () => {
  const seen = new Set(Array.from({ length: 60 }, newCodes).flat().join('').replaceAll('-', ''))
  expect(seen.size).toBe(32)
})
it('reads a code however it was typed', () => {
  expect(readCode('ab01-cdef-ghjk-mnpq')).toBe('AB01CDEFGHJKMNPQ')
  expect(readCode('  ABOL CDEF GHJKMNPQ ')).toBe('AB01CDEFGHJKMNPQ') // O for 0 and L for 1
})
it('refuses what cannot be a code', () => {
  for (const bad of ['', 'AB01', 'AB01-CDEF-GHJK-MNPQ-R', 'AB01-CDEF-GHJK-MNPU', null, 7, 'x'.repeat(5000)]) expect(readCode(bad)).toBe(null)
})
it('stores only a hash, different for each account', async () => {
  const hash = await hashCode('asha-id', 'AB01CDEFGHJKMNPQ')
  expect(hash).toMatch(/^[\w-]{43}$/)
  expect(await hashCode('asha-id', 'AB01CDEFGHJKMNPQ')).toBe(hash)
  expect(await hashCode('ravi-id', 'AB01CDEFGHJKMNPQ')).not.toBe(hash)
})
