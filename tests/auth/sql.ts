// A real SQLite database in memory that answers like the one of a Durable Object, for unit tests.
import { DatabaseSync } from 'node:sqlite'
import type { Sql } from '../../server/auth/limits.ts'

export function memorySql(): Sql {
  const database = new DatabaseSync(':memory:')
  return {
    exec(query, ...values) {
      const rows = database.prepare(query).all(...values)
      return { toArray: () => rows }
    },
  }
}
