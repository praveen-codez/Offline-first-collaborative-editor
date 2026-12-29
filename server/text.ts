// One branch's text in the room's database: a snapshot, and the changes since. Main has its own tables, which are
// older than branches, so documents made before them need no conversion.
import * as Y from 'yjs'
import { createDoc } from '../core/doc.ts'
import type { BranchId } from '../core/branches.ts'

const COMPACT_AFTER = 500 // changes
const MAX_ROW = 1_000_000 // bytes; SQLite allows 2 MB

/** The branch comes last in each statement, as main's have none. */
const MAIN = {
  snapshot: 'SELECT data FROM snapshot ORDER BY part',
  changes: 'SELECT data FROM changes ORDER BY id',
  addChange: 'INSERT INTO changes(data) VALUES(?)',
  addPart: 'INSERT INTO snapshot(part, data) VALUES(?, ?)',
  clear: ['DELETE FROM snapshot', 'DELETE FROM changes'],
}
const BRANCH: typeof MAIN = {
  snapshot: 'SELECT data FROM branch_snapshot WHERE branch = ? ORDER BY part',
  changes: 'SELECT data FROM branch_changes WHERE branch = ? ORDER BY id',
  addChange: 'INSERT INTO branch_changes(data, branch) VALUES(?, ?)',
  addPart: 'INSERT INTO branch_snapshot(part, data, branch) VALUES(?, ?, ?)',
  clear: ['DELETE FROM branch_snapshot WHERE branch = ?', 'DELETE FROM branch_changes WHERE branch = ?'],
}

export function createTextTables(sql: SqlStorage): void {
  sql.exec('CREATE TABLE IF NOT EXISTS changes(id INTEGER PRIMARY KEY AUTOINCREMENT, data BLOB NOT NULL)')
  sql.exec('CREATE TABLE IF NOT EXISTS snapshot(part INTEGER PRIMARY KEY, data BLOB NOT NULL)')
  sql.exec('CREATE TABLE IF NOT EXISTS branch_changes(id INTEGER PRIMARY KEY AUTOINCREMENT, branch TEXT NOT NULL, data BLOB NOT NULL)')
  sql.exec('CREATE INDEX IF NOT EXISTS changes_of_branch ON branch_changes(branch, id)')
  sql.exec('CREATE TABLE IF NOT EXISTS branch_snapshot(branch TEXT NOT NULL, part INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY(branch, part))')
}

export class StoredText {
  readonly doc = createDoc()
  private readonly storage: DurableObjectStorage
  private readonly say: typeof MAIN
  private readonly key: string[]
  private storedChanges = 0

  constructor(storage: DurableObjectStorage, branch: BranchId) {
    this.storage = storage
    this.say = branch ? BRANCH : MAIN
    this.key = branch ? [branch] : []
    const { sql } = storage
    const parts = sql.exec<{ data: ArrayBuffer }>(this.say.snapshot, ...this.key).toArray()
    if (parts.length) Y.applyUpdate(this.doc, join(parts.map((row) => new Uint8Array(row.data))))
    for (const row of sql.exec<{ data: ArrayBuffer }>(this.say.changes, ...this.key)) {
      Y.applyUpdate(this.doc, new Uint8Array(row.data))
      this.storedChanges++
    }
  }

  store(data: Uint8Array): void {
    if (data.length <= MAX_ROW) this.storage.sql.exec(this.say.addChange, data, ...this.key)
    else this.storeAll(Y.mergeUpdates([Y.encodeStateAsUpdate(this.doc), data])) // too big for one row
  }

  /** Adds a change that has been stored. */
  apply(data: Uint8Array): void {
    this.storedChanges++
    Y.applyUpdate(this.doc, data)
    if (this.storedChanges < COMPACT_AFTER) return
    this.storeAll(Y.encodeStateAsUpdate(this.doc)) // one snapshot, so that waking up stays fast
    this.storedChanges = 0
  }

  /** Replaces everything stored with one snapshot, cut into rows. */
  private storeAll(all: Uint8Array): void {
    this.storage.transactionSync(() => {
      for (const clear of this.say.clear) this.storage.sql.exec(clear, ...this.key)
      for (let start = 0, part = 0; start < all.length; start += MAX_ROW, part++) {
        this.storage.sql.exec(this.say.addPart, part, all.slice(start, start + MAX_ROW), ...this.key)
      }
    })
  }
}

function join(parts: Uint8Array[]): Uint8Array {
  const all = new Uint8Array(parts.reduce((size, part) => size + part.length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}
