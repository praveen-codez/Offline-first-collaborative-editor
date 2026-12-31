// The QR code of a link.
import { expect, test } from 'vitest'
import { qrPath } from '../web/qr.ts'

test('the code has an empty edge and its three corner squares', () => {
  const { size, path } = qrPath('https://example.com/p/0123456789abcdef')
  const dark = new Set([...path.matchAll(/M(\d+) (\d+)/g)].map(([, x, y]) => `${x},${y}`))
  expect((size - 8 - 21) % 4).toBe(0) // QR codes are 21, 25, 29... squares wide
  for (const [x, y] of [[4, 4], [size - 5, 4], [4, size - 5]]) expect(dark.has(`${x},${y}`)).toBe(true)
  for (const at of dark) for (const place of at.split(',').map(Number)) expect(place >= 4 && place < size - 4).toBe(true)
})

test('a longer link needs a larger code', () => {
  expect(qrPath(`https://example.com/#${'a'.repeat(32)}~${'b'.repeat(22)}`).size).toBeGreaterThan(qrPath('a').size)
})
