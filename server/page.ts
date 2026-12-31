// One Durable Object for each public page. It holds the finished page and nothing of the document, so visitors never
// reach the text's room, with its history and its people.
import { DurableObject } from 'cloudflare:workers'
import { KeyValues } from './sql.ts'
import type { Env } from './worker.ts'

const MAX_ROW = 1_000_000 // bytes; SQLite allows 2 MB
/** No scripts, nothing from elsewhere, no frames, and not for search engines. */
export const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex',
  'Referrer-Policy': 'same-origin', // other sites learn nothing, and the report form still says where it is from
  'Cache-Control': 'no-cache',
}

export class Page extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS parts(part INTEGER PRIMARY KEY, data BLOB NOT NULL)')
  }

  private get blocked(): boolean {
    return !!new KeyValues(this.ctx.storage.sql, 'meta').read<boolean>('blocked')
  }

  /** False if this page was blocked. */
  put(html: string): boolean {
    if (this.blocked) return false
    const all = new TextEncoder().encode(html)
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec('DELETE FROM parts')
      for (let start = 0, part = 0; start < all.length; start += MAX_ROW, part++) this.ctx.storage.sql.exec('INSERT INTO parts(part, data) VALUES(?, ?)', part, all.slice(start, start + MAX_ROW))
    })
    return true
  }

  remove(): void {
    this.ctx.storage.sql.exec('DELETE FROM parts')
  }

  /** Taken down by whoever runs the site. It cannot be published again. */
  block(): void {
    this.remove()
    new KeyValues(this.ctx.storage.sql, 'meta').write('blocked', true)
  }

  override fetch(): Response {
    const parts = this.ctx.storage.sql.exec<{ data: ArrayBuffer }>('SELECT data FROM parts ORDER BY part').toArray()
    if (!parts.length) return new Response('There is no page here.', { status: 404, headers: { ...PAGE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' } })
    return new Response(new Blob(parts.map((row) => row.data)), { headers: PAGE_HEADERS })
  }
}
