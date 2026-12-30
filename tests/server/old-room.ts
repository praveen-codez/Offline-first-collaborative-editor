// The real server, except that each document starts as one from before the accounts were written again. Its ID says
// which: OLD_OWNED has the owner key in OLD_KEY, and every other one never had an owner.
import { Room as RealRoom } from '../../server/room.ts'
import type { Env } from '../../server/worker.ts'
export { Identity, default } from '../../server/worker.ts'

interface OldEnv extends Env {
  OLD_OWNED: string
  OLD_KEY: string
  OLD_ROOM_KEY: string
}

export class Room extends RealRoom {
  constructor(ctx: DurableObjectState, env: OldEnv) {
    const { sql } = ctx.storage
    if (!sql.exec("SELECT name FROM sqlite_master WHERE name = 'rules'").toArray().length) {
      sql.exec('CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)')
      sql.exec('CREATE TABLE people(id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT, guest INTEGER NOT NULL, role TEXT, trusted INTEGER NOT NULL, review TEXT)')
      sql.exec('CREATE TABLE proposals(person TEXT PRIMARY KEY, data BLOB NOT NULL)')
      sql.exec('CREATE TABLE branch_reviews(person TEXT NOT NULL, branch TEXT NOT NULL, review TEXT NOT NULL, data BLOB, PRIMARY KEY(person, branch))')
      sql.exec("INSERT INTO settings VALUES('room-key', ?)", atob(env.OLD_ROOM_KEY))
      if (ctx.id.name === env.OLD_OWNED) {
        sql.exec("INSERT INTO settings VALUES('settings', ?)", JSON.stringify({ owners: ['old'], ownerKey: env.OLD_KEY, roomSig: 'x', access: 'edit', guests: true, protectedMain: false, ownersBranch: false }))
        sql.exec("INSERT INTO people VALUES('old', 'Praveen', NULL, 0, NULL, 1, NULL)")
      }
    }
    super(ctx, env)
  }
}
