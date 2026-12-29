// A document's merge requests, kept in its room's database.
import type { BranchId } from '../core/branches.ts'
import { LONGEST_REQUEST, type RequestInfo, type RequestState } from '../core/requests.ts'
import type { User } from '../core/roles.ts'

const MOST_SENT = 50 // the newest ones; older ones stay stored

type Request = Omit<RequestInfo, 'yours'> & { maker: string } // account ID
/** One line, as it is shown inside a sentence. */
const clean = (text: string): string => text.replace(/[\s\p{C}]+/gu, ' ').trim().slice(0, LONGEST_REQUEST)

export class RequestList {
  readonly all = new Map<number, Request>() // oldest first
  private readonly sql: SqlStorage

  constructor(sql: SqlStorage) {
    this.sql = sql
    sql.exec("CREATE TABLE IF NOT EXISTS requests(n INTEGER PRIMARY KEY AUTOINCREMENT, branch TEXT NOT NULL, maker TEXT NOT NULL, by TEXT NOT NULL, message TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'open', decidedBy TEXT, answer TEXT NOT NULL DEFAULT '')")
    for (const row of sql.exec<Request & Record<string, SqlStorageValue>>(`SELECT * FROM (SELECT * FROM requests ORDER BY state = 'open' DESC, n DESC LIMIT ${MOST_SENT}) ORDER BY n`)) {
      this.all.set(row.n, { ...row })
    }
  }

  openFor(branch: BranchId): Request | undefined {
    return [...this.all.values()].find((request) => request.branch === branch && request.state === 'open')
  }

  add(branch: BranchId, message: string, user: User, by: string): void {
    const text = clean(message)
    const { n } = this.sql.exec<{ n: number }>('INSERT INTO requests(branch, maker, by, message) VALUES(?, ?, ?, ?) RETURNING n', branch, user.id, by, text).one()
    this.all.set(n, { n, branch, maker: user.id, by, message: text, state: 'open', decidedBy: null, answer: '' })
    const oldest = [...this.all.values()].find(({ state }) => state !== 'open')
    if (this.all.size > MOST_SENT && oldest) this.all.delete(oldest.n)
  }

  decide(request: Request, state: Exclude<RequestState, 'open'>, decidedBy: string, answer = ''): void {
    const text = clean(answer)
    this.sql.exec('UPDATE requests SET state = ?, decidedBy = ?, answer = ? WHERE n = ?', state, decidedBy, text, request.n)
    this.all.set(request.n, { ...request, state, decidedBy, answer: text })
  }

  /** A guest signed in: what they asked for is theirs still. */
  changeMaker(from: string, to: string): void {
    if (![...this.all.values()].some(({ maker }) => maker === from)) return
    this.sql.exec('UPDATE requests SET maker = ? WHERE maker = ?', to, from)
    for (const request of this.all.values()) if (request.maker === from) request.maker = to
  }

  listFor(user: User | null): RequestInfo[] {
    return [...this.all.values()].map(({ maker, ...request }) => ({ ...request, yours: maker === user?.id }))
  }
}
