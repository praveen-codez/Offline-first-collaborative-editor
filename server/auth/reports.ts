// Reports about public pages, kept until whoever runs the site has read them. The oldest go first.
import type { Sql } from '../sql.ts'
import { LIMITS, Limits } from './limits.ts'

const MOST = 500

export class Reports {
  private readonly sql: Sql
  private readonly limits: Limits
  private readonly now: () => number

  constructor(sql: Sql, now: () => number = Date.now) {
    this.sql = sql
    this.now = now
    this.limits = new Limits(sql, now)
    sql.exec('CREATE TABLE IF NOT EXISTS reports(n INTEGER PRIMARY KEY AUTOINCREMENT, page TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL)')
  }

  /** False if this network has sent too many. */
  add(page: string, reason: string, network: string): boolean {
    if (!this.limits.take([[`report from ${network}`, LIMITS.report]])) return false
    this.sql.exec('INSERT INTO reports(page, reason, at) VALUES(?, ?, ?)', page, reason, this.now())
    this.sql.exec('DELETE FROM reports WHERE n <= (SELECT max(n) FROM reports) - ?', MOST)
    return true
  }

  list(): Record<string, unknown>[] {
    return this.sql.exec('SELECT page, reason, at FROM reports ORDER BY n DESC').toArray()
  }
}
