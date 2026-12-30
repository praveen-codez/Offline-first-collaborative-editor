// Whether a document was deleted, and whether it has been erased. Once erased, only this remains of it: without it,
// any device that still has a copy would send the whole text again, and the room would keep it.
import { KeyValues, type Sql } from '../sql.ts'

interface Life {
  deleted: number | null // when the owner deleted it. A time only for people to read, and to know when to erase it
  erased: boolean
}
export const KEEP = 30 * 24 * 60 * 60 * 1000 // a deleted document can be brought back for this long

export class Lifetime {
  private life: Life
  private readonly sql: Sql
  private table: KeyValues

  constructor(sql: Sql) {
    this.sql = sql
    this.table = new KeyValues(sql, 'lifetime')
    this.life = { deleted: null, erased: false, ...this.table.read<Partial<Life>>('life') }
  }

  get deleted(): number | null {
    return this.life.deleted
  }
  get erased(): boolean {
    return this.life.erased
  }

  delete(now: number): void {
    if (this.life.deleted === null && !this.life.erased) this.keep({ deleted: now })
  }
  restore(): void {
    if (!this.life.erased) this.keep({ deleted: null })
  }
  /** After everything else was deleted from storage, this table too. */
  markErased(): void {
    this.table = new KeyValues(this.sql, 'lifetime')
    this.keep({ erased: true })
  }

  private keep(change: Partial<Life>): void {
    this.life = { ...this.life, ...change }
    this.table.write('life', this.life)
  }
}
