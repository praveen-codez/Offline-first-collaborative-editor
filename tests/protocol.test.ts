import { expect, test } from 'vitest'
import { MessageType, pack, unpack } from '../core/protocol.ts'

test('a frame survives the round trip', () => {
  const data = new Uint8Array([0, 1, 255])
  expect(unpack(pack(MessageType.change, 4_000_000_000, data).buffer)).toEqual({ type: 3, id: 4_000_000_000, data })
})
test('an empty payload is allowed', () => {
  expect(unpack(pack(MessageType.saved, 7).buffer).data).toHaveLength(0)
})
test('the ID is big endian', () => {
  expect([...pack(1, 258)]).toEqual([1, 0, 0, 1, 2])
})
test('a frame without a full header is refused', () => {
  expect(() => unpack(new ArrayBuffer(4))).toThrow(RangeError)
})
