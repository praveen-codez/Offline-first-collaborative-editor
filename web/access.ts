// What this person may do in the open document, as the server last said, and the key they settle clashes with.
// Kept on the device, so the page knows it while offline too.
import type { Grant } from '../core/doc.ts'
import { createKey, signClaim, type KeyPair, type Signer } from '../core/owner.ts'
import { canRead, canSettle, canWrite, type Ask, type FromServer, type Review, type Role, type RoomState } from '../core/roles.ts'
import { deviceKey, localStore, type KeptOwner } from './store.ts'

interface Kept {
  role: Role | null // null: the server has not said yet
  owner: string | null // their name
  review: Review | null // what became of changes the server did not accept
  grant: Grant | null
}

export interface AccessOptions {
  docId: string
  ownerKey: KeptOwner | null
  /** The document was on this device already. */
  opened: boolean
  ask: (ask: Ask) => void
  /** A guest may not own a document on servers where people can sign in. */
  mayClaim: () => boolean
  onChange: () => void
}

export class Access {
  state: RoomState | null = null // null while offline since the page opened
  signer: Signer | null
  private kept: Kept
  private device: KeyPair | null = null
  private readonly options: AccessOptions
  private readonly slot: string

  constructor(options: AccessOptions) {
    this.options = options
    this.slot = `access:${options.docId}`
    this.signer = options.ownerKey
    const stored = localStore.getItem(this.slot)
    this.kept = stored ? (JSON.parse(stored) as Kept) : { role: null, owner: null, review: null, grant: null }
  }

  /** Reads this device's own key, for settling clashes offline with an earlier grant. */
  async load(): Promise<void> {
    if (this.kept.grant) await this.useGrant(this.kept.grant)
  }

  get role(): Role | null {
    return this.kept.role
  }
  get ownerName(): string | null {
    return this.kept.owner
  }
  get mayRead(): boolean {
    return !this.kept.role || canRead(this.kept.role)
  }
  /** Changes that the owner has yet to accept, or has rejected, must be dealt with before typing more. */
  get mayWrite(): boolean {
    const { review, role } = this.kept
    if (review && review !== 'accepted') return false
    return role ? canWrite(role) : !!this.options.ownerKey || this.options.opened
  }

  receive(message: FromServer): void {
    if ('grant' in message) {
      this.keep({ grant: message.grant })
      void this.useGrant(message.grant).then(this.options.onChange, console.error)
      return
    }
    const { state } = message
    this.state = state
    this.keep({ role: state.you.role, owner: state.owner?.name ?? null, review: state.you.review })
    void this.prepareToSettle(state).catch(console.error)
    this.options.onChange()
  }

  /** Proves ownership if this device holds the owner key, or asks to be allowed to settle clashes without it. */
  private async prepareToSettle({ you, roomKey, signed }: RoomState): Promise<void> {
    const { ownerKey, ask, mayClaim } = this.options
    if (ownerKey) {
      if (you.id && (you.role !== 'owner' || !signed) && mayClaim()) {
        ask({ ask: 'claim', pub: ownerKey.pub, ...(await signClaim(ownerKey, you.id, roomKey)) })
      }
      return
    }
    const { grant } = this.kept
    if (!canSettle(you.role)) {
      this.signer = null
      if (grant) this.keep({ grant: null })
    } else if (!grant || grant.room !== roomKey || grant.user !== you.id) ask({ ask: 'key', pub: (await this.deviceKey()).pub })
  }

  private async useGrant(grant: Grant): Promise<void> {
    const key = await this.deviceKey()
    if (this.options.ownerKey || !this.kept.role || !canSettle(this.kept.role)) return // not needed, or no longer allowed
    this.signer = { ...key, docId: this.options.docId, grant }
  }

  private async deviceKey(): Promise<KeyPair> {
    this.device ??= (await deviceKey.get()) ?? null
    if (!this.device) {
      this.device = await createKey()
      await deviceKey.put(this.device)
    }
    return this.device
  }

  private keep(change: Partial<Kept>): void {
    this.kept = { ...this.kept, ...change }
    localStore.setItem(this.slot, JSON.stringify(this.kept))
  }
}
