// What this person may do in the open document, as the server last said, and the key they settle clashes with.
// Kept on the device, so the page knows it while offline too.
import { MAIN, type BranchId, type BranchInfo } from '../core/branches.ts'
import type { Grant } from '../core/doc.ts'
import { createKey, signClaim, type KeyPair, type Signer } from '../core/owner.ts'
import type { Ask, FromServer, Review, RoomState } from '../core/room-messages.ts'
import { may, type Role } from '../core/roles.ts'
import { deviceKey, localStore, type KeptOwner } from './store.ts'

interface Kept {
  role: Role | null // null: the server has not said yet
  owner: string | null // their name
  review: Review | null // what became of changes the server did not accept
  grant: Grant | null
  branches: BranchInfo[] // so that they can be opened offline
  protectedMain: boolean
  ownersBranch: boolean
  keyRetired: boolean
  deleted: number | null // for the owner: when the deleted document will be erased
}
const NOTHING: Kept = { deleted: null, keyRetired: false, role: null, owner: null, review: null, grant: null, branches: [], protectedMain: false, ownersBranch: false }

export interface AccessOptions {
  docId: string
  branch: BranchId
  ownerKey: KeptOwner | null
  /** The document was on this device already. */
  opened: boolean
  ask: (ask: Ask) => void
  /** Only an account can own a document, as a guest exists in one browser only. */
  mayClaim: () => boolean
  onChange: () => void
}

export class Access {
  state: RoomState | null = null // null while offline since the page opened
  online = false
  signer: Signer | null
  private kept: Kept
  private device: KeyPair | null = null
  private readonly options: AccessOptions
  private readonly slot: string
  private readonly reviewSlot: string // for a branch: each has its own, while the rest is about the whole document

  constructor(options: AccessOptions) {
    this.options = options
    this.slot = `access:${options.docId}`
    this.reviewSlot = `review:${options.docId}/${options.branch}`
    this.kept = this.stored()
    this.signer = this.ownerKey
    if (options.branch !== MAIN) this.kept.review = localStore.getItem(this.reviewSlot) as Review | null
  }

  /** Reads this device's own key, for settling clashes offline with an earlier grant. */
  async load(): Promise<void> {
    if (this.kept.grant) await this.useGrant(this.kept.grant)
  }

  /** The key this document was made with, if this device has it. It means nothing once the document was given away. */
  get ownerKey(): KeptOwner | null {
    return this.kept.keyRetired ? null : this.options.ownerKey
  }
  get deleted(): number | null {
    return this.kept.deleted
  }
  get keyRetired(): boolean {
    return this.kept.keyRetired
  }
  get role(): Role | null {
    return this.kept.role
  }
  get ownerName(): string | null {
    return this.kept.owner
  }
  get branches(): readonly BranchInfo[] {
    return this.kept.branches
  }
  /** Why there is no text to show for this branch, if so. An empty page would look like an empty document. */
  get missing(): 'gone' | 'not-here-yet' | null {
    if (this.state) return this.state.noBranch ? 'gone' : null
    return this.options.branch !== MAIN && !this.options.opened ? 'not-here-yet' : null
  }
  get isClosed(): boolean {
    return this.kept.branches.some(({ id, closed }) => id === this.options.branch && closed)
  }
  /** Main is protected, and this person is someone who has to use a branch instead. */
  get mustBranch(): boolean {
    const { role, protectedMain } = this.kept
    return protectedMain && this.options.branch === MAIN && role === 'editor'
  }
  get mayBranch(): boolean {
    const { role, ownersBranch } = this.kept
    return !this.missing && !!role && may(role, 'write') && (!ownersBranch || may(role, 'settle'))
  }
  /** This person may not change the text, only suggest changes to it. */
  get suggests(): boolean {
    const { role } = this.kept
    return !!role && may(role, 'suggest') && !may(role, 'write')
  }
  /** Their open branch of suggestions, if they have one. */
  get ownSuggestions(): BranchInfo | undefined {
    return this.suggests ? this.kept.branches.find(({ parent, closed, mayClose }) => parent === MAIN && !closed && mayClose) : undefined
  }
  get mayRead(): boolean {
    if (this.missing) return false
    return !this.kept.role || may(this.kept.role, 'read')
  }
  /** Changes that the owner has yet to accept, or has rejected, must be dealt with before typing more. */
  get mayWrite(): boolean {
    const { review, role } = this.kept
    if (this.missing || this.isClosed || this.mustBranch || this.kept.deleted !== null) return false
    if (review && review !== 'accepted') return false
    // Whoever only suggests types on a branch they made, which is one they may close.
    if (this.suggests) return this.options.branch !== MAIN && this.kept.branches.some(({ id, mayClose }) => id === this.options.branch && mayClose)
    return role ? may(role, 'write') : !!this.ownerKey || this.options.opened
  }

  receive(message: FromServer): void {
    if ('grant' in message) {
      this.keep({ grant: message.grant })
      void this.useGrant(message.grant).then(this.options.onChange, console.error)
      return
    }
    if (!('state' in message)) return
    const { state } = message
    this.state = state
    this.keep({ deleted: state.deleted, keyRetired: state.keyRetired, protectedMain: state.protectedMain, ownersBranch: state.ownersBranch, role: state.you.role, owner: state.owner?.name ?? null, review: state.you.review, ...(may(state.you.role, 'read') && { branches: state.branches }) })
    void this.prepareToSettle(state).catch(console.error)
    this.options.onChange()
  }

  /** Proves ownership if this device holds the owner key, or asks to be allowed to settle clashes without it. */
  private async prepareToSettle({ you, roomKey, signed }: RoomState): Promise<void> {
    const { ask, mayClaim } = this.options
    const { ownerKey } = this
    if (ownerKey) {
      if (you.id && (you.role !== 'owner' || !signed) && mayClaim()) {
        ask({ ask: 'claim', pub: ownerKey.pub, ...(await signClaim(ownerKey, you.id, roomKey)) })
      }
      return
    }
    const { grant } = this.kept
    if (!may(you.role, 'settle')) {
      this.signer = null
      if (grant) this.keep({ grant: null })
    } else if (!grant || grant.room !== roomKey || grant.user !== you.id) ask({ ask: 'key', pub: (await this.deviceKey()).pub })
  }

  private async useGrant(grant: Grant): Promise<void> {
    const key = await this.deviceKey()
    if (this.ownerKey || !this.kept.role || !may(this.kept.role, 'settle')) return // not needed, or no longer allowed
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
    // Another tab can have another branch open, so only what changed is written.
    const { review, ...shared } = change
    const onMain = this.options.branch === MAIN
    localStore.setItem(this.slot, JSON.stringify({ ...this.stored(), ...(onMain ? change : shared) }))
    if (onMain || review === undefined) return
    if (review) localStore.setItem(this.reviewSlot, review)
    else localStore.removeItem(this.reviewSlot)
  }
  private stored(): Kept {
    return { ...NOTHING, ...(JSON.parse(localStore.getItem(this.slot) ?? '{}') as Partial<Kept>) }
  }
}
