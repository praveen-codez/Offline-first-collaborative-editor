// The real server, except that connecting with ?failSaves=N makes the room's next N writes fail.
import { Room as RealRoom } from '../../server/room.ts'
import type { StoredText } from '../../server/text.ts'
export { Identity, default } from '../../server/worker.ts'

export class Room extends RealRoom {
  private failures = 0
  override async fetch(request: Request): Promise<Response> {
    this.failures += Number(new URL(request.url).searchParams.get('failSaves') ?? 0)
    return super.fetch(request)
  }
  protected override store(text: StoredText, data: Uint8Array): void {
    if (this.failures > 0) {
      this.failures--
      throw new Error('pretend the store is full')
    }
    super.store(text, data)
  }
}
