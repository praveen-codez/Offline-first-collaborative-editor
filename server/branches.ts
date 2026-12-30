// A document's list of branches, kept in its room's database.
import { cleanBranchName, MAIN, MAIN_NAME, MOST_BRANCHES, MOST_OPEN, type BranchId } from '../core/branches.ts'
import type { User } from '../core/roles.ts'

export interface Branch {
  id: BranchId
  name: string
  parent: BranchId
  maker: string // account ID
  by: string // their name then
  closed: boolean
}
type BranchRow = Omit<Branch, 'closed'> & { closed: number }

export class BranchList {
  readonly all = new Map<BranchId, Branch>() // oldest first
  private readonly sql: SqlStorage

  constructor(sql: SqlStorage) {
    this.sql = sql
    sql.exec('CREATE TABLE IF NOT EXISTS branches(n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, parent TEXT NOT NULL, maker TEXT NOT NULL, by TEXT NOT NULL, closed INTEGER NOT NULL)')
    for (const row of sql.exec<BranchRow>('SELECT id, name, parent, maker, by, closed FROM branches ORDER BY n')) {
      this.all.set(row.id, { ...row, closed: !!row.closed })
    }
  }

  has(id: BranchId): boolean {
    return id === MAIN || this.all.has(id)
  }

  /** Why a branch with this name cannot be open now, or null if it can. `but` is one that will not be in its way. */
  problem(name: string, but?: Branch): 'name' | 'many' | null {
    const open = [...this.all.values()].filter(({ id, closed }) => !closed && id !== but?.id)
    if (open.length >= MOST_OPEN) return 'many'
    const wanted = name.toLowerCase()
    return !name || wanted === MAIN_NAME || open.some((branch) => branch.name.toLowerCase() === wanted) ? 'name' : null
  }

  add(given: string, parent: BranchId, user: User, by: string): Branch | 'name' | 'many' {
    const name = cleanBranchName(given)
    const problem = this.all.size >= MOST_BRANCHES ? 'many' : this.problem(name)
    if (problem) return problem
    const id = [...crypto.getRandomValues(new Uint8Array(6))].map((byte) => byte.toString(16).padStart(2, '0')).join('')
    const branch: Branch = { id, name, parent, maker: user.id, by, closed: false }
    this.sql.exec('INSERT INTO branches(id, name, parent, maker, by, closed) VALUES(?, ?, ?, ?, ?, 0)', id, name, parent, user.id, by)
    this.all.set(id, branch)
    return branch
  }

  /** Only for one that never got its text. */
  remove({ id }: Branch): void {
    this.sql.exec('DELETE FROM branches WHERE id = ?', id)
    this.all.delete(id)
  }

  rename(branch: Branch, given: string): 'name' | null {
    const name = cleanBranchName(given)
    if (!name || this.problem(name, branch) === 'name') return 'name'
    this.sql.exec('UPDATE branches SET name = ? WHERE id = ?', name, branch.id)
    this.all.set(branch.id, { ...branch, name })
    return null
  }

  setClosed(branch: Branch, closed: boolean): void {
    this.sql.exec('UPDATE branches SET closed = ? WHERE id = ?', Number(closed), branch.id)
    this.all.set(branch.id, { ...branch, closed })
  }

  /** A guest signed in: what they made is theirs still. */
  changeMaker(from: string, to: string): void {
    if (![...this.all.values()].some(({ maker }) => maker === from)) return
    this.sql.exec('UPDATE branches SET maker = ? WHERE maker = ?', to, from)
    for (const branch of this.all.values()) if (branch.maker === from) branch.maker = to
  }
}
