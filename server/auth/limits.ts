// Counts tries, so that nobody can guess passwords or make accounts without end.

import type { Sql } from '../sql.ts'

/** After `most` tries, no more until `wait` milliseconds after the last one. */
export interface Limit {
  most: number
  wait: number
}
type Counted = [key: string, limit: Limit]

const MINUTE = 60_000
export const LIMITS = {
  /** Wrong passwords for one account from one network. */
  accountHere: { most: 5, wait: 15 * MINUTE },
  /** For one account from everywhere, in case many computers guess together. */
  account: { most: 50, wait: 15 * MINUTE },
  /** From one network for any names, also names that do not exist. Ten people share one Wi-Fi. */
  network: { most: 30, wait: 15 * MINUTE },
  /** New accounts and guests from one network. */
  newPeople: { most: 60, wait: 60 * MINUTE },
  /** Changes of one account's username. Each old one stays reserved, so there is an end to them. */
  rename: { most: 3, wait: 30 * 24 * 60 * MINUTE },
  /** Questions whether a username is free, from one account. */
  nameCheck: { most: 60, wait: 15 * MINUTE },
  /** Reports about public pages from one network. */
  report: { most: 5, wait: 60 * MINUTE },
  /** Invitations from one account, as each one says whether a username exists. */
  invite: { most: 30, wait: 15 * MINUTE },
} satisfies Record<string, Limit>

export class Limits {
  private readonly sql: Sql
  private readonly now: () => number

  constructor(sql: Sql, now: () => number = Date.now) {
    this.sql = sql
    this.now = now
    sql.exec('CREATE TABLE IF NOT EXISTS tries(key TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL)')
  }

  /**
   * Counts one try against each limit. False, and nothing counted, if one of them is reached.
   * Call it before the slow check of a password: then many guesses at once cannot all slip through.
   */
  take(limits: readonly Counted[]): boolean {
    if (limits.some(([key, { most }]) => this.count(key) >= most)) return false
    for (const [key, { wait }] of limits) {
      this.sql.exec('INSERT OR REPLACE INTO tries(key, count, until) VALUES(?, ?, ?)', key, this.count(key) + 1, this.now() + wait)
    }
    return true
  }

  /** Starts a count again from nothing. */
  forget(key: string): void {
    this.sql.exec('DELETE FROM tries WHERE key = ?', key)
  }

  /** Takes back one try that turned out to be right. */
  giveBack(key: string): void {
    this.sql.exec('UPDATE tries SET count = count - 1 WHERE key = ? AND count > 0', key)
  }

  clean(): void {
    this.sql.exec('DELETE FROM tries WHERE until <= ?', this.now())
  }

  private count(key: string): number {
    const [row] = this.sql.exec('SELECT count FROM tries WHERE key = ? AND until > ?', key, this.now()).toArray()
    return (row?.count as number | undefined) ?? 0
  }
}

/** Whom an address belongs to. A home with IPv6 has billions of addresses, which share the first half. */
export function networkOf(address: string | null): string {
  if (!address) return 'unknown'
  if (!address.includes(':')) return address
  if (address.includes('.')) return address.slice(address.lastIndexOf(':') + 1)
  const [start = [], end = []] = address.split('::').map((half) => half.split(':').filter(Boolean))
  const groups = [...start, ...Array<string>(Math.max(0, 8 - start.length - end.length)).fill('0'), ...end]
  return `${groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(':')}::/64`
}
