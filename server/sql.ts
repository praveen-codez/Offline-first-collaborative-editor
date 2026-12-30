/** The part of a Durable Object's database that the stores need. Unit tests give them one in memory instead. */
export interface Sql {
  exec(query: string, ...values: (string | number | null | Uint8Array)[]): { toArray(): Record<string, unknown>[] }
}

/** A small table of names and values. Its name has to come from the code, never from a person. */
export class KeyValues {
  private readonly sql: Sql
  private readonly table: string

  constructor(sql: Sql, table: string) {
    this.sql = sql
    this.table = table
    sql.exec(`CREATE TABLE IF NOT EXISTS ${table}(key TEXT PRIMARY KEY, value TEXT NOT NULL)`)
  }
  read<T>(key: string): T | null {
    const [row] = this.sql.exec(`SELECT value FROM ${this.table} WHERE key = ?`, key).toArray()
    return row ? (JSON.parse(row.value as string) as T) : null
  }
  write(key: string, value: unknown): void {
    this.sql.exec(`INSERT OR REPLACE INTO ${this.table}(key, value) VALUES(?, ?)`, key, JSON.stringify(value))
  }
}
