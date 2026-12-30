// What a document's owner decided about everyone at once, who the owners are, and the keys that prove it.
import { checkClaim, createKey, exportPrivate, importPrivate, signGrant, type KeyPair } from '../../core/owner.ts'
import type { Grant } from '../../core/doc.ts'
import type { Rules } from '../../core/roles.ts'
import type { Ask } from '../../core/room-messages.ts'
import { KeyValues, type Sql } from '../sql.ts'

export interface Settings extends Rules {
  ownerKey: string | null // public half. The document's ID is made from it
  roomSig: string | null // the owner key's permission for this room to vouch for people
  keyRetired: boolean // the document was given away, and whoever has the first key must not take it back
  protectedMain: boolean
  ownersBranch: boolean
}
/** A document nobody has claimed. What is here about access counts only once somebody has. */
const START: Settings = { owners: [], owned: false, access: 'ask', guests: false, ownerKey: null, roomSig: null, keyRetired: false, protectedMain: false, ownersBranch: false }

export class RuleBook {
  settings: Settings
  roomPub: string // public half of the room's key
  private readonly table: KeyValues
  private room: KeyPair | null = null

  constructor(sql: Sql) {
    this.table = new KeyValues(sql, 'rules')
    this.settings = { ...START, ...this.table.read<Partial<Settings>>('settings') }
    this.roomPub = this.table.read<{ pub: string }>('room-key')?.pub ?? ''
  }

  change(settings: Partial<Settings>): void {
    this.settings = { ...this.settings, ...settings }
    this.table.write('settings', this.settings)
  }

  /** Makes an account that proves it holds the owner key an owner. False if the proof is wrong. */
  async claim(user: string, docId: string, claim: Extract<Ask, { ask: 'claim' }>): Promise<boolean> {
    if (this.settings.keyRetired || !(await checkClaim(docId, user, this.roomPub, claim))) return false
    this.change({ owned: true, ownerKey: claim.pub, roomSig: claim.roomSig, owners: [...new Set([...this.settings.owners, user])] })
    return true
  }

  /** The room's own key, made once. It vouches for people, after the owner key has vouched for it. */
  async roomKey(): Promise<KeyPair> {
    if (this.room) return this.room
    const stored = this.table.read<{ priv: string; pub: string }>('room-key')
    if (stored) return (this.room = { priv: await importPrivate(stored.priv), pub: stored.pub })
    const made = await createKey()
    const priv = await exportPrivate(made.priv)
    if (this.table.read('room-key')) return this.roomKey() // another connection made one meanwhile
    this.table.write('room-key', { priv, pub: made.pub })
    this.roomPub = made.pub
    return (this.room = made)
  }

  /** Takes over a key that was made before. */
  useKey(key: { priv: string; pub: string }): void {
    this.table.write('room-key', key)
    this.roomPub = key.pub
  }

  /** Lets one device of somebody settle clashes. Every other device can check it, also offline. */
  async grant(docId: string, device: string, user: string): Promise<Grant | null> {
    const { ownerKey, roomSig } = this.settings
    return ownerKey && roomSig ? signGrant(await this.roomKey(), ownerKey, roomSig, docId, device, user) : null
  }
}
