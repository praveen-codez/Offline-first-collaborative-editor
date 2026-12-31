// The share links of one document, and who got their access from which.
import { cleanLabel, MOST_LINKS, type LinkInfo, type LinkRight } from '../../core/links.ts'
import type { GivenRole } from '../../core/roles.ts'
import type { Sql } from '../sql.ts'

const DAY = 24 * 60 * 60 * 1000

export interface Join {
  person: string
  gave: GivenRole
  before: GivenRole | null // what the owner had given them by name
}

export class Links {
  private readonly sql: Sql

  constructor(sql: Sql) {
    this.sql = sql
    // The codes are kept as they are, so that the owner can copy a link again. Whoever can read this table can read the text too.
    sql.exec('CREATE TABLE IF NOT EXISTS links(code TEXT PRIMARY KEY, label TEXT NOT NULL, access TEXT NOT NULL, guests INTEGER NOT NULL, ends INTEGER)')
    sql.exec('CREATE TABLE IF NOT EXISTS link_joins(code TEXT NOT NULL, person TEXT PRIMARY KEY, gave TEXT NOT NULL, before TEXT)')
  }

  /** A new link's code, or null if there is no room for another. */
  make(label: string, access: LinkRight, guests: boolean, days: number, now: number): string | null {
    if (this.sql.exec('SELECT code FROM links').toArray().length >= MOST_LINKS) return null
    const code = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
    this.sql.exec('INSERT INTO links(code, label, access, guests, ends) VALUES(?, ?, ?, ?, ?)', code, cleanLabel(label), access, Number(guests), days ? now + days * DAY : null)
    return code
  }

  list(): LinkInfo[] {
    return this.sql.exec('SELECT code, label, access, guests, ends, (SELECT count(*) FROM link_joins j WHERE j.code = l.code) AS joined FROM links l ORDER BY rowid').toArray()
      .map((row) => ({ ...row, guests: !!row.guests }) as unknown as LinkInfo)
  }

  /** The link with this code, if it can still be used. */
  usable(code: string, now: number): LinkInfo | undefined {
    return this.list().find((link) => link.code === code && (link.ends === null || link.ends > now))
  }

  joined(code: string, { person, gave, before }: Join): void {
    // Someone raised by a second link keeps what they had before the first one.
    const [earlier] = this.sql.exec('SELECT before FROM link_joins WHERE person = ?', person).toArray()
    this.sql.exec('INSERT OR REPLACE INTO link_joins(code, person, gave, before) VALUES(?, ?, ?, ?)', code, person, gave, earlier ? (earlier.before as string | null) : before)
  }

  /** Turns a link off for good, and says who had joined with it. */
  remove(code: string): Join[] {
    const joins = this.sql.exec('SELECT person, gave, before FROM link_joins WHERE code = ?', code).toArray() as unknown as Join[]
    this.sql.exec('DELETE FROM link_joins WHERE code = ?', code)
    this.sql.exec('DELETE FROM links WHERE code = ?', code)
    return joins
  }

  /** A guest signed in: what they got by a link is now the account's. */
  move(from: string, to: string): void {
    this.sql.exec('UPDATE OR IGNORE link_joins SET person = ? WHERE person = ?', to, from)
    this.sql.exec('DELETE FROM link_joins WHERE person = ?', from)
  }
}
