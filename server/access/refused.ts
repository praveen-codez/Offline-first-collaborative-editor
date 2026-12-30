// Changes the room did not accept from someone who could edit before. They wait for the owner, and their author is
// told what became of them. There is one entry for each person and branch.
import type { BranchId } from '../../core/branches.ts'
import type { Review } from '../../core/room-messages.ts'
import type { Sql } from '../sql.ts'

export class RefusedChanges {
  private readonly reviews = new Map<string, Review>() // asked for with every message, so kept in memory
  private readonly sql: Sql

  constructor(sql: Sql) {
    this.sql = sql
    sql.exec('CREATE TABLE IF NOT EXISTS refused(person TEXT NOT NULL, branch TEXT NOT NULL, review TEXT NOT NULL, data BLOB, PRIMARY KEY(person, branch))')
    this.readAll()
  }

  reviewOf(person: string, branch: BranchId): Review | null {
    return this.reviews.get(keyOf(person, branch)) ?? null
  }
  /** The changes themselves, while they wait. */
  dataOf(person: string, branch: BranchId): Uint8Array | null {
    const [row] = this.sql.exec('SELECT data FROM refused WHERE person = ? AND branch = ?', person, branch).toArray()
    return row?.data ? new Uint8Array(row.data as ArrayBuffer) : null
  }
  /** Keeps an outcome, and the changes if they still wait. */
  set(person: string, branch: BranchId, review: Review | null, data: Uint8Array | null = null): void {
    if (review) {
      this.sql.exec('INSERT OR REPLACE INTO refused(person, branch, review, data) VALUES(?, ?, ?, ?)', person, branch, review, data)
      this.reviews.set(keyOf(person, branch), review)
    } else {
      this.sql.exec('DELETE FROM refused WHERE person = ? AND branch = ?', person, branch)
      this.reviews.delete(keyOf(person, branch))
    }
  }
  /** What the owner has yet to decide about. */
  waiting(): { id: string; size: number; branch: BranchId }[] {
    return this.sql.exec('SELECT person AS id, length(data) AS size, branch FROM refused WHERE data IS NOT NULL ORDER BY rowid').toArray() as { id: string; size: number; branch: BranchId }[]
  }
  /** A guest signed in, and is somebody else from now on. */
  move(from: string, to: string): void {
    this.sql.exec('UPDATE OR IGNORE refused SET person = ? WHERE person = ?', to, from)
    this.readAll()
  }

  private readAll(): void {
    this.reviews.clear()
    for (const { person, branch, review } of this.sql.exec('SELECT person, branch, review FROM refused').toArray()) this.reviews.set(keyOf(person as string, branch as string), review as Review)
  }
}
const keyOf = (person: string, branch: BranchId): string => `${person}/${branch}`
