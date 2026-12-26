// Owner key: create, sign, check. Uses only Web Crypto, so it runs in browsers, Workers and Node.
import type * as Y from 'yjs'
import { metaOf, type Note } from './doc.ts'

export interface Owner {
  priv: CryptoKey
  pub: string // base64 SPKI
  docId: string
}

const KEY = { name: 'ECDSA', namedCurve: 'P-256' }
const SIGNATURE = { name: 'ECDSA', hash: 'SHA-256' }

const toBase64 = (bytes: ArrayBuffer): string => btoa(String.fromCharCode(...new Uint8Array(bytes)))
const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

/** The document ID comes from the owner's public key, so any device can check a pick offline. */
export async function docIdOf(pub: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', fromBase64(pub)))
  return [...hash.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function createOwnerKey(): Promise<Owner> {
  const pair = await crypto.subtle.generateKey(KEY, true, ['sign', 'verify'])
  const pub = toBase64(await crypto.subtle.exportKey('spki', pair.publicKey))
  return { priv: pair.privateKey, pub, docId: await docIdOf(pub) }
}

/** Tells everyone who the owner is. `origin` must be one the recorder ignores, as this is not an edit. */
export function announceOwner(doc: Y.Doc, owner: Owner, name: string, origin: unknown): void {
  const now = metaOf(doc).get('owner')
  if (now?.pub === owner.pub && now.name === name) return
  doc.transact(() => metaOf(doc).set('owner', { pub: owner.pub, name }), origin)
}

/** The owner's name, or null if no valid owner is known for this document. */
export async function ownerName(doc: Y.Doc, docId: string): Promise<string | null> {
  const record = metaOf(doc).get('owner')
  try {
    return record && (await docIdOf(record.pub)) === docId ? String(record.name) : null
  } catch {
    return null
  }
}

/** The owner's backup file. Whoever has it can settle clashes in this document. */
export async function exportOwner(owner: Owner): Promise<string> {
  const priv = toBase64(await crypto.subtle.exportKey('pkcs8', owner.priv))
  return JSON.stringify({ version: 1, docId: owner.docId, pub: owner.pub, priv }, null, 2)
}

/** Reads a backup. Null unless it is a working key for this very document. */
export async function importOwner(backup: string, docId: string): Promise<Owner | null> {
  try {
    const { version, pub, priv } = JSON.parse(backup) as Record<string, unknown>
    if (version !== 1 || typeof pub !== 'string' || typeof priv !== 'string') return null
    if ((await docIdOf(pub)) !== docId) return null
    const signing = await crypto.subtle.importKey('pkcs8', fromBase64(priv), KEY, true, ['sign'])
    const checking = await crypto.subtle.importKey('spki', fromBase64(pub), KEY, false, ['verify'])
    const sample = new TextEncoder().encode(docId)
    const signature = await crypto.subtle.sign(SIGNATURE, signing, sample)
    if (!(await crypto.subtle.verify(SIGNATURE, checking, signature, sample))) return null
    return { priv: signing, pub, docId }
  } catch {
    return null
  }
}

/** Every field a pick claims, in a fixed order. Changing this order breaks every existing signature. */
function payload(docId: string, note: Note, typed: string): Uint8Array<ArrayBuffer> {
  const { author, client, n, seen, from, to, sv, dels, online } = note
  const fields = ['pick-v1', docId, author, client, n, pairs(seen), from, to, pairs(sv), dels, online, typed]
  return new TextEncoder().encode(JSON.stringify(fields))
}
const pairs = (counts: Record<string, number>) =>
  Object.keys(counts)
    .sort()
    .map((key) => [key, counts[key]])

export async function signPick(owner: Owner, note: Note, typed: string): Promise<string> {
  return toBase64(await crypto.subtle.sign(SIGNATURE, owner.priv, payload(owner.docId, note, typed)))
}

export async function checkPick(docId: string, note: Note, typed: string): Promise<boolean> {
  try {
    if (!note.sig || !note.pub || (await docIdOf(note.pub)) !== docId) return false
    const key = await crypto.subtle.importKey('spki', fromBase64(note.pub), KEY, false, ['verify'])
    return await crypto.subtle.verify(SIGNATURE, key, fromBase64(note.sig), payload(docId, note, typed))
  } catch {
    return false // damaged key or signature
  }
}
