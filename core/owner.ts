// Owner key: create, sign, check. Uses only Web Crypto, so it runs in browsers, Workers and Node.
import type * as Y from 'yjs'
import { metaOf, type Grant, type Note } from './doc.ts'

export interface KeyPair {
  priv: CryptoKey
  pub: string // base64 SPKI
}
/** What it takes to settle clashes in a document: the owner key, or a device's own key with a grant. */
export interface Signer extends KeyPair {
  docId: string
  grant?: Grant
}
/** The holder of the owner key. */
export type Owner = Signer

const KEY = { name: 'ECDSA', namedCurve: 'P-256' }
const SIGNATURE = { name: 'ECDSA', hash: 'SHA-256' }

const toBase64 = (bytes: ArrayBuffer): string => btoa(String.fromCharCode(...new Uint8Array(bytes)))
const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

/** The document ID comes from the owner's public key, so any device can check a pick offline. */
export async function docIdOf(pub: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', fromBase64(pub)))
  return [...hash.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function createKey(): Promise<KeyPair> {
  // The casts are for Cloudflare's types, which do not work out the result from the arguments.
  const pair = (await crypto.subtle.generateKey(KEY, true, ['sign', 'verify'])) as CryptoKeyPair
  return { priv: pair.privateKey, pub: toBase64((await crypto.subtle.exportKey('spki', pair.publicKey)) as ArrayBuffer) }
}
export async function createOwnerKey(): Promise<Owner> {
  const key = await createKey()
  return { ...key, docId: await docIdOf(key.pub) }
}
export const exportPrivate = async (key: CryptoKey): Promise<string> => toBase64((await crypto.subtle.exportKey('pkcs8', key)) as ArrayBuffer)
export const importPrivate = (text: string): Promise<CryptoKey> => crypto.subtle.importKey('pkcs8', fromBase64(text), KEY, true, ['sign'])

const bytesOf = (fields: unknown[]) => new TextEncoder().encode(JSON.stringify(fields))
async function sign(key: CryptoKey, fields: unknown[]): Promise<string> {
  return toBase64(await crypto.subtle.sign(SIGNATURE, key, bytesOf(fields)))
}
/** False if anything is wrong, including a damaged key. */
async function verify(pub: string, signature: string, fields: unknown[]): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey('spki', fromBase64(pub), KEY, false, ['verify'])
    return await crypto.subtle.verify(SIGNATURE, key, fromBase64(signature), bytesOf(fields))
  } catch {
    return false
  }
}
const isOwnerKey = async (pub: string, docId: string): Promise<boolean> => (await docIdOf(pub).catch(() => '')) === docId

/* Proof for the server that an account holds the owner key, and the owner key's permission for the room. */
const claimOf = (docId: string, user: string) => ['own-v1', docId, user]
const roomOf = (docId: string, room: string) => ['room-v1', docId, room]
const deviceOf = (docId: string, pub: string, user: string) => ['grant-v1', docId, pub, user]

export async function signClaim({ priv, docId }: Owner, user: string, room: string): Promise<{ sig: string; roomSig: string }> {
  return { sig: await sign(priv, claimOf(docId, user)), roomSig: await sign(priv, roomOf(docId, room)) }
}
export async function checkClaim(docId: string, user: string, room: string, claim: { pub: string; sig: string; roomSig: string }): Promise<boolean> {
  if (!(await isOwnerKey(claim.pub, docId))) return false
  return (await verify(claim.pub, claim.sig, claimOf(docId, user))) && (await verify(claim.pub, claim.roomSig, roomOf(docId, room)))
}

/** The room lets one of a person's devices settle clashes. */
export async function signGrant(room: KeyPair, owner: string, roomSig: string, docId: string, device: string, user: string): Promise<Grant> {
  return { owner, room: room.pub, roomSig, user, sig: await sign(room.priv, deviceOf(docId, device, user)) }
}
export async function checkGrant(docId: string, device: string, { owner, room, roomSig, user, sig }: Grant): Promise<boolean> {
  return (await isOwnerKey(owner, docId)) && (await verify(owner, roomSig, roomOf(docId, room))) && (await verify(room, sig, deviceOf(docId, device, user)))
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
  const priv = await exportPrivate(owner.priv)
  return JSON.stringify({ version: 1, docId: owner.docId, pub: owner.pub, priv }, null, 2)
}

/** Reads a backup. Null unless it is a working key for this very document. */
export async function importOwner(backup: string, docId: string): Promise<Owner | null> {
  try {
    const { version, pub, priv } = JSON.parse(backup) as Record<string, unknown>
    if (version !== 1 || typeof pub !== 'string' || typeof priv !== 'string') return null
    if ((await docIdOf(pub)) !== docId) return null
    const signing = await importPrivate(priv)
    if (!(await verify(pub, await sign(signing, [docId]), [docId]))) return null // someone else's private key
    return { priv: signing, pub, docId }
  } catch {
    return null
  }
}

/** Every field a pick claims, in a fixed order. Changing this order breaks every existing signature. */
function payload(docId: string, note: Note, typed: string): unknown[] {
  const { author, client, n, seen, from, to, sv, dels, online, branch } = note
  // Only when there is one, so that picks made before branches existed stay valid.
  return ['pick-v1', docId, author, client, n, pairs(seen), from, to, pairs(sv), dels, online, typed, ...(branch === undefined ? [] : [branch])]
}
const pairs = (counts: Record<string, number>) =>
  Object.keys(counts)
    .sort()
    .map((key) => [key, counts[key]])

export const signPick = (signer: Signer, note: Note, typed: string): Promise<string> => sign(signer.priv, payload(signer.docId, note, typed))

export async function checkPick(docId: string, note: Note, typed: string): Promise<boolean> {
  const { sig, pub, grant } = note
  if (!sig || !pub) return false
  if (!(await isOwnerKey(pub, docId)) && !(grant && (await checkGrant(docId, pub, grant).catch(() => false)))) return false
  return verify(pub, sig, payload(docId, note, typed))
}
