// Binary frame: 1 byte type, 4 bytes message ID (big endian), then the payload.
export const MessageType = { hello: 1, missing: 2, change: 3, saved: 4, presence: 5, control: 6, refused: 7, proposal: 8, branch: 9 } as const

const HEADER = 5

export interface Message {
  type: number
  id: number
  data: Uint8Array<ArrayBuffer>
}

export function pack(type: number, id = 0, data: Uint8Array = new Uint8Array()): Uint8Array<ArrayBuffer> {
  const frame = new Uint8Array(HEADER + data.length)
  frame[0] = type
  new DataView(frame.buffer).setUint32(1, id)
  frame.set(data, HEADER)
  return frame
}

export function unpack(raw: ArrayBuffer): Message {
  if (raw.byteLength < HEADER) throw new RangeError('Frame is shorter than its header')
  const frame = new Uint8Array(raw)
  return { type: frame[0]!, id: new DataView(raw).getUint32(1), data: frame.slice(HEADER) }
}
