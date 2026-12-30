// Rooms made before the accounts were written again hold people and roles that belong to accounts which no longer
// exist. They start again, and keep only what still means something: the room's key, and whether there was an owner.
import type { Sql } from '../sql.ts'
import type { RuleBook, Settings } from './rules.ts'

const OLD = ['settings', 'people', 'proposals', 'branch_reviews']

export function startAgain(sql: Sql, rules: RuleBook): void {
  if (!sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'settings'").toArray().length) return
  const read = <T>(key: string): T | null => {
    const [row] = sql.exec('SELECT value FROM settings WHERE key = ?', key).toArray()
    return row ? (JSON.parse(row.value as string) as T) : null
  }
  const before = read<Partial<Settings>>('settings')
  // With an owner it is closed until they come back. Open, it would show a private text to anyone with the link.
  if (before?.ownerKey) rules.change({ owned: true, ownerKey: before.ownerKey })
  const key = read<{ priv: string; pub: string }>('room-key')
  if (key) rules.useKey(key)
  for (const table of OLD) sql.exec(`DROP TABLE IF EXISTS ${table}`)
}
