// The one Durable Object that knows everyone. It runs the account store on its database, answers /api/* and /auth/*,
// and tells documents when a session that has them open is over.
import { DurableObject } from 'cloudflare:workers'
import type { User } from '../../core/roles.ts'
import type { Env } from '../worker.ts'
import { AccountStore, type IndexEntry } from './accounts.ts'
import { Reports } from './reports.ts'
import { answer } from './routes.ts'

const DAY = 24 * 60 * 60 * 1000

export class Identity extends DurableObject<Env> {
  private readonly store: AccountStore
  private readonly reported: Reports

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.reported = new Reports(ctx.storage.sql)
    this.store = new AccountStore(ctx.storage.sql, (session, documents) => ctx.waitUntil(this.close(session, documents)))
    void ctx.blockConcurrencyWhile(async () => {
      if ((await ctx.storage.getAlarm()) === null) await ctx.storage.setAlarm(Date.now() + DAY)
    })
  }

  override fetch(request: Request): Promise<Response> {
    return answer(request, this.store, this.env)
  }

  /** Whose token this is, asked by the Worker when someone opens a document. */
  open(token: string, document: string): { user: User; session: string } | null {
    const known = this.store.who(token)
    if (known) this.store.visited(known.session, document)
    return known
  }

  /** Somebody says that a public page is not right. */
  report(page: string, reason: string, network: string): boolean {
    return this.reported.add(page, reason, network)
  }
  reports(): Record<string, unknown>[] {
    return this.reported.list()
  }

  /** A room says who owns its document and who was invited to it. */
  indexDocument(document: string, title: string, owner: string, people: IndexEntry[]): void {
    this.store.indexDocument(document, title, owner, people)
  }

  /** The account an invitation is for, if there is one. */
  accountFor(asker: string, handle: string): { account: string | null } | 'many' {
    return this.store.inviteLookup(asker, handle)
  }

  override async alarm(): Promise<void> {
    this.store.clean()
    await this.deleteDue()
    await this.ctx.storage.setAlarm(Date.now() + DAY)
  }

  /** Accounts whose 30 days are over. The documents first: if one cannot be erased, the account waits a day. */
  private async deleteDue(): Promise<void> {
    for (const person of this.store.dueDeletions()) {
      try {
        for (const { document } of this.store.ownedBy(person)) await this.env.ROOM.getByName(document).eraseFor(person)
        this.store.remove(person)
      } catch (error) {
        console.error('An account could not be deleted', error)
      }
    }
  }

  /** Signing out also closes the documents that are open. */
  private async close(session: string, documents: string[]): Promise<void> {
    const results = await Promise.allSettled(documents.map((id) => this.env.ROOM.getByName(id).endSession(session)))
    for (const result of results) if (result.status === 'rejected') console.error('A document could not be closed', result.reason)
  }
}

export const identity = (env: Env) => env.IDENTITY.getByName('identity')
