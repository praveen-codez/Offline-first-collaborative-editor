// Storing passwords, checking them, and refusing the ones that are guessed first.
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

/** How much work one guess takes. N is a power of two, stored as its exponent. */
export interface Cost {
  log2N: number
  r: number
  p: number
}
/** 16 MB of memory for each guess: https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html */
export const COST: Cost = { log2N: 14, r: 8, p: 5 }
const HASH_BYTES = 32
const SALT_BYTES = 16

/** What to store in place of a password: the method, its cost, the salt and the hash. */
export async function hashPassword(password: string, cost = COST): Promise<string> {
  const salt = randomBytes(SALT_BYTES)
  const hash = await derive(password, salt, cost)
  return ['scrypt', cost.log2N, cost.r, cost.p, salt.toString('base64url'), hash.toString('base64url')].join('$')
}

/** Whether this is the password. With nothing stored it does the same slow work, so that the time tells nobody which accounts exist. */
export async function checkPassword(password: string, stored: string | null, usual = COST): Promise<boolean> {
  const known = readStored(stored)
  const hash = await derive(password, known?.salt ?? randomBytes(SALT_BYTES), known?.cost ?? usual)
  return !!known && timingSafeEqual(hash, known.hash)
}

function derive(password: string, salt: Uint8Array, { log2N, r, p }: Cost): Promise<Buffer> {
  // Keyboards write letters with accents in different ways, so all of them are brought to one form.
  const text = password.normalize('NFKC')
  return new Promise((done, fail) => scrypt(text, salt, HASH_BYTES, { N: 2 ** log2N, r, p, maxmem: 64 * 2 ** 20 }, (error, hash) => (error ? fail(error) : done(hash))))
}

function readStored(stored: string | null): { cost: Cost; salt: Buffer; hash: Buffer } | null {
  const [, log2N, r, p, salt, hash] = stored?.match(/^scrypt\$(1[0-6])\$(8)\$(\d)\$([\w-]{22})\$([\w-]{43})$/) ?? []
  if (!salt || !hash) return null
  return { cost: { log2N: Number(log2N), r: Number(r), p: Number(p) }, salt: Buffer.from(salt, 'base64url'), hash: Buffer.from(hash, 'base64url') }
}

/* Choosing one. */

export type BadPassword = 'short' | 'long' | 'common' | 'personal'
const SHORTEST = 12
const LONGEST = 200 // enough for any sentence, and short enough to be no work for the server
const LEAST_OWN = 4 // characters that must be left without the parts that are guessed first
const COMMON =
  /p[a@4][s$5]{2}w[o0]rd|qwerty(uiop)?|asdf(ghjkl)?|zxcv(bnm)?|1q2w3e4r(5t)?(6y)?|1qaz2wsx(3edc)?|iloveyou|sunshine|princess|football|baseball|cricket|superman|batman|trustno1|w[e3]lc[o0]m[e3]|[a@]dmin|l[e3]tm[e3]in|monkey|dragon|master|secret|login|india|google|variorum|(19|20)\d\d/g

/** Why this may not be a new password, or null if it is fine. `own` is what others know of the person: username, email address. */
export function whyNot(password: string, own: readonly string[]): BadPassword | null {
  const { length } = [...password]
  if (length < SHORTEST) return 'short'
  if (length > LONGEST) return 'long'
  const lower = password.normalize('NFKC').toLowerCase()
  if (new Set(lower).size < 5 || withoutRuns(lower.replace(COMMON, '')).length < LEAST_OWN) return 'common'
  // The longest first, as an email address often holds the username.
  const words = own.map((each) => each.toLowerCase()).flatMap((each) => [each, each.split('@')[0]!]).sort((a, b) => b.length - a.length)
  let rest = lower
  for (const word of words) if (word) rest = rest.replaceAll(word, '')
  return withoutRuns(rest.replace(COMMON, '')).length < LEAST_OWN ? 'personal' : null
}

/** Leaves out three or more characters that repeat or count up or down, such as "aaa", "1234" and "cba". */
function withoutRuns(text: string): string {
  let rest = ''
  for (let i = 0; i < text.length; ) {
    const step = text.charCodeAt(i + 1) - text.charCodeAt(i)
    let end = i + 1
    if (Math.abs(step) <= 1) while (text.charCodeAt(end) - text.charCodeAt(end - 1) === step) end++
    if (end - i < 3) end = i + 1
    if (end - i === 1) rest += text[i]
    i = end
  }
  return rest
}
