// A link as a QR code, so a phone can open it. Drawn as SVG with DOM calls.
import qrcode from 'qrcode-generator'

const QUIET = 4 // empty modules around the code, which readers need
const SVG = 'http://www.w3.org/2000/svg'

/** The dark squares as an SVG path, and how many squares wide the whole picture is. */
export function qrPath(address: string): { size: number; path: string } {
  const code = qrcode(0, 'M') // 0: as small as the address allows
  code.addData(address)
  code.make()
  const count = code.getModuleCount()
  let path = ''
  for (let row = 0; row < count; row++) {
    for (let column = 0; column < count; column++) if (code.isDark(row, column)) path += `M${column + QUIET} ${row + QUIET}h1v1h-1z`
  }
  return { size: count + 2 * QUIET, path }
}

export function drawQr(address: string): SVGSVGElement {
  const { size, path } = qrPath(address)
  const picture = document.createElementNS(SVG, 'svg')
  picture.setAttribute('class', 'qr')
  picture.setAttribute('viewBox', `0 0 ${size} ${size}`)
  picture.setAttribute('shape-rendering', 'crispEdges')
  picture.setAttribute('role', 'img')
  picture.setAttribute('aria-label', 'QR code of the link')
  const squares = document.createElementNS(SVG, 'path')
  squares.setAttribute('d', path)
  picture.append(squares)
  return picture
}
