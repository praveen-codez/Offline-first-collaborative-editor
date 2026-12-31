// What happened to who may open a document and do what in it: people let in, invited, changed or removed, the rules,
// decisions about offline changes, transfer, deleting and restoring. Only the owner and co-owners see it.
import type { Deed, Happening } from '../../core/room-messages.ts'
import type { Sql } from '../sql.ts'

export const MOST_ENTRIES = 500 // the oldest go first

export class Activity {
  private readonly sql: Sql

  constructor(sql: Sql) {
    this.sql = sql
    // The number keeps the order. The time is only for people to read: it comes from the clock of the moment.
    sql.exec('CREATE TABLE IF NOT EXISTS activity(n INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, by TEXT NOT NULL, deed TEXT NOT NULL)')
  }

  add(by: string, deed: Deed, at: number): void {
    this.sql.exec('INSERT INTO activity(at, by, deed) VALUES(?, ?, ?)', at, by, JSON.stringify(deed))
    this.sql.exec('DELETE FROM activity WHERE n <= (SELECT max(n) FROM activity) - ?', MOST_ENTRIES)
  }

  /** Newest first. */
  list(): Happening[] {
    return this.sql.exec('SELECT n, at, by, deed FROM activity ORDER BY n DESC').toArray().map((row) => ({ n: row.n as number, at: row.at as number, by: row.by as string, deed: JSON.parse(row.deed as string) as Deed }))
  }
}
