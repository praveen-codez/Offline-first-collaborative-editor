// Recovery codes: the way back in for someone who forgot their password, as this site sends no emails.
import { createHash, randomBytes } from 'node:crypto'

const HOW_MANY = 8
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ' // 32 of them, without I, L, O and U
const LENGTH = 16 // 5 bits each, so 80 random bits: too many to guess, even from a copy of the database

/** New codes to show once, such as "7K2Q-M4XP-0ZRT-9HWB". */
export const newCodes = (): string[] =>
  Array.from({ length: HOW_MANY }, () => {
    const letters = [...randomBytes(LENGTH)].map((byte) => LETTERS[byte % 32]).join('')
    return letters.match(/.{4}/g)!.join('-')
  })

/** A code as someone typed it: spaces, dashes and small letters do not matter, nor O for 0. Null if it cannot be one. */
export function readCode(typed: unknown): string | null {
  if (typeof typed !== 'string' || typed.length > 100) return null
  const code = typed.toUpperCase().replace(/[\s-]/g, '').replaceAll('O', '0').replace(/[IL]/g, '1')
  return code.length === LENGTH && [...code].every((letter) => LETTERS.includes(letter)) ? code : null
}

/** What is stored. A fast hash is enough: unlike a password, a random code cannot be guessed from a list. */
export const hashCode = (account: string, code: string): string => createHash('sha256').update(`${account}:${code}`).digest('base64url')
