// The change of theme. Going dark, ink is poured over the page and runs down it. Going light, an eraser rubs the dark
// page away. The browser holds a picture of the old page still (a view transition), the new page shows through a shape
// that grows, and a canvas above both draws the ink or the eraser at its edge.
const POUR = 1300
const RUB = 1500
const FRAMES = 64

/** The height, in pixels, above which the new page shows at `x`. `u` goes from 0 to 1. */
type Edge = (x: number, u: number) => number

/** Changes the page with `apply`, in a browser that has view transitions. A newer change ends one that still runs. */
export function changeTheme(apply: () => void, toDark: boolean): void {
  const wide = document.documentElement.clientWidth
  const high = innerHeight
  const canvas = document.createElement('canvas')
  canvas.className = 'theme-ink'
  canvas.setAttribute('aria-hidden', 'true')
  const sharp = Math.min(devicePixelRatio, 1.5)
  canvas.width = wide * sharp
  canvas.height = high * sharp
  const before = colours()
  const change = document.startViewTransition(() => {
    apply()
    document.body.append(canvas)
  })
  const { edge, draw } = toDark ? pour(wide, high) : rub(wide, high)
  let reveal: Animation | undefined
  change.ready.then(
    () => {
      const shapes = Array.from({ length: FRAMES + 1 }, (_, i) => ({ clipPath: shapeOf(edge, i / FRAMES, wide) }))
      const moving = (reveal = document.documentElement.animate(shapes, { duration: toDark ? POUR : RUB, fill: 'both', pseudoElement: '::view-transition-new(root)' }))
      const pen = canvas.getContext('2d')!
      const now = toDark ? colours() : before // both draw with the colours of the dark page
      const light = toDark ? before : colours()
      const frame = () => {
        const u = Number(moving.effect!.getComputedTiming().progress ?? 1)
        pen.setTransform(sharp, 0, 0, sharp, 0, 0)
        pen.clearRect(0, 0, wide, high)
        if (u >= 1 || !canvas.isConnected) return
        draw(pen, u, now, light)
        requestAnimationFrame(frame)
      }
      frame()
    },
    () => {}, // skipped, for example because another theme was chosen meanwhile
  )
  void change.finished.finally(() => {
    reveal?.cancel()
    canvas.remove()
  })
}

type Colours = Record<'desk' | 'bar' | 'main' | 'accent' | 'raised' | 'line', string>
function colours(): Colours {
  const style = getComputedStyle(document.documentElement)
  const read = (name: string) => style.getPropertyValue(`--${name}`).trim()
  return { desk: read('desk'), bar: read('bar'), main: read('main'), accent: read('accent'), raised: read('raised'), line: read('line') }
}

const STEP = 12 // pixels between two points of an edge
function shapeOf(edge: Edge, u: number, wide: number): string {
  const points = ['0px -50px']
  for (let x = 0; x < wide + STEP; x += STEP) points.push(`${x}px ${edge(x, u).toFixed(1)}px`)
  return `polygon(${points.join()}, ${wide + STEP}px -50px)`
}
const clamp = (v: number): number => Math.min(1, Math.max(0, v))
const smooth = (v: number): number => clamp(v) ** 2 * (3 - 2 * clamp(v))

interface Scene {
  edge: Edge
  draw: (pen: CanvasRenderingContext2D, u: number, dark: Colours, light: Colours) => void
}

/** Three coats of ink run down, aubergine, crimson and navy, and the dark page is what they leave behind. */
function pour(wide: number, high: number): Scene {
  const coat = (reach: number) => {
    const drips: { x: number; half: number; long: number; early: number }[] = []
    for (let x = 20 + Math.random() * 40; x < wide; x += 60 + Math.random() * 90) {
      drips.push({ x, half: 13 + Math.random() * 24, long: (0.12 + Math.random() ** 2 * 0.5) * high * reach, early: Math.random() * 0.12 })
    }
    const at: Edge = (x, v) => {
      const flood = -0.12 * high + 1.2 * high * (0.35 * clamp(v) + 0.65 * smooth(v))
      let lowest = flood + 9 * Math.sin(x / 47 + v * 5)
      for (const drip of drips) {
        const grown = Math.sin(Math.PI * clamp((v + drip.early) * 0.9)) // quick at first, and caught up by the flood
        lowest += drip.long * grown * Math.exp(-(((x - drip.x) / drip.half) ** 4))
      }
      return lowest
    }
    return { drips, at }
  }
  const [first, second, third, last] = [coat(1), coat(0.75), coat(0.6), coat(0.3)]
  const LAG = 0.24
  const v = (u: number, late: number) => (u - late) / (1 - LAG)
  const edge: Edge = (x, u) => last.at(x, v(u, LAG)) - 6
  const band = (pen: CanvasRenderingContext2D, u: number, front: Edge, colour: string) => {
    pen.beginPath()
    for (let x = 0; x < wide + 4; x += 4) pen.lineTo(x, Math.max(front(x, u), edge(x, u)))
    // The same points as in `shapeOf`, and a little higher, so that the old page is never seen between the two.
    for (let x = Math.ceil(wide / STEP) * STEP; x >= 0; x -= STEP) pen.lineTo(x, edge(x, u) - 28)
    pen.closePath()
    pen.fillStyle = colour
    pen.fill()
  }
  return {
    edge,
    draw(pen, u, dark, light) {
      const front: Edge = (x, at) => first.at(x, v(at, 0))
      pen.save()
      pen.shadowColor = 'rgb(0 0 0 / 0.35)'
      pen.shadowBlur = 18
      pen.shadowOffsetY = 6
      band(pen, u, front, light.main)
      pen.restore()
      first.drips.forEach(({ x, half, long }, i) => {
        const tip = front(x, u)
        // Wet: a thin light along one side of each drip, and some of them let a drop fall.
        pen.fillStyle = 'rgb(255 255 255 / 0.34)'
        pen.beginPath()
        pen.ellipse(x - half * 0.5, tip - half * 1.5, 2.4, half * 0.8, 0.06, 0, Math.PI * 2)
        pen.fill()
        const falling = (u - 0.12 - (i % 5) * 0.05) / 0.4
        if (i % 2 || falling <= 0 || falling >= 1) return
        pen.fillStyle = light.main
        pen.beginPath()
        pen.ellipse(x, tip + falling ** 2 * (high * 0.5 + long), half * 0.32, half * 0.32 * (1.25 + falling), 0, 0, Math.PI * 2)
        pen.fill()
      })
      band(pen, u, (x, at) => second.at(x, v(at, 0.08)), dark.main)
      band(pen, u, (x, at) => third.at(x, v(at, 0.14)), dark.desk)
    },
  }
}

/** An eraser goes from side to side, each time lower, and the light page is what was under the dark one. */
function rub(wide: number, high: number): Scene {
  const SWEEPS = 5
  const h = high / 4
  // How far down the page is clean at the left and at the right, after each sweep.
  const clean: [left: number, right: number][] = [[-60, -60]]
  for (let i = 0; i < SWEEPS; i++) {
    const [left, right] = clean[i]!
    clean.push(i === 0 ? [0.75 * h, 1.25 * h] : i % 2 ? [left + 1.5 * h, right + 0.5 * h] : [left + 0.5 * h, right + 1.5 * h])
  }
  const lineAt = (i: number, x: number) => clean[i]![0] + (clean[i]![1] - clean[i]![0]) * (x / wide)
  const REACH = 90 // the eraser starts and ends beyond the sides
  const where = (u: number) => {
    const part = Math.min(SWEEPS - 0.0001, u * SWEEPS)
    const sweep = Math.floor(part)
    const way = sweep % 2 ? -1 : 1
    const gone = (1 - Math.cos(Math.PI * (part - sweep))) / 2
    const along = -REACH + (wide + 2 * REACH) * gone
    return { sweep, way, x: way > 0 ? along : wide - along, speed: Math.sin(Math.PI * (part - sweep)) }
  }
  const rough = Array.from({ length: Math.ceil(wide / STEP) + 3 }, () => Math.random() * 9 - 4.5) // like chalk
  const edge: Edge = (x, u) => {
    if (u >= 1) return high + 60
    const now = where(u)
    const passed = smooth(((now.x - x) * now.way) / 46 + 0.5)
    return lineAt(now.sweep, x) * (1 - passed) + lineAt(now.sweep + 1, x) * passed + rough[Math.max(0, Math.round(x / STEP))]!
  }
  const crumbs = Array.from({ length: 90 }, () => {
    const born = Math.random() * 0.92
    const { x, sweep, way } = where(born)
    return { born, x, y: lineAt(sweep + 1, x) - Math.random() * h * 0.8, side: way * (40 + Math.random() * 220), up: 60 + Math.random() * 160, size: 3 + Math.random() * 7, spin: Math.random() * 9 - 4, red: Math.random() < 0.35 }
  })
  return {
    edge,
    draw(pen, u, dark, light) {
      for (const { born, x, y, side, up, size, spin, red } of crumbs) {
        const age = ((u - born) * RUB) / 1000
        if (age < 0 || age > 0.75) continue
        pen.save()
        pen.translate(x + side * age, y - up * age + 900 * age ** 2)
        pen.rotate(spin * age * 3)
        pen.globalAlpha = 1 - age / 0.75
        pen.fillStyle = red ? dark.main : dark.desk
        pen.fillRect(-size / 2, -size / 4, size, size / 2)
        pen.restore()
      }
      const { x, sweep, way, speed } = where(u)
      const [above, below] = [Math.max(lineAt(sweep, clampTo(x, wide)), lineAt(sweep + 1, clampTo(x, wide)) - h * 1.5), lineAt(sweep + 1, clampTo(x, wide))]
      const long = h * 1.02
      const thick = Math.min(110, h * 0.5)
      pen.save()
      pen.translate(x, (above + below) / 2)
      pen.rotate(way * (0.1 + 0.2 * speed))
      pen.shadowColor = 'rgb(0 0 0 / 0.45)'
      pen.shadowBlur = 26
      pen.shadowOffsetY = 14
      const part = (from: number, to: number, colour: string, corners: number | number[]) => {
        pen.fillStyle = colour
        pen.beginPath()
        pen.roundRect(-thick / 2, from * long - long / 2, thick, (to - from) * long, corners)
        pen.fill()
      }
      part(0, 1, light.raised, 14)
      pen.shadowColor = 'transparent'
      part(0.24, 0.76, light.main, 0)
      part(0.24, 0.3, light.accent, 0)
      part(0.7, 0.76, light.accent, 0)
      // The logo on its sleeve
      const s = thick / 58
      pen.translate(-16 * s, -16 * s)
      pen.scale(s, s)
      pen.fillStyle = light.raised
      pen.fill(new Path2D('M4 5h9l6 22h-6z'))
      pen.fillStyle = light.accent
      pen.fill(new Path2D('M28 5h-9l-6 22h6z'))
      pen.restore()
    },
  }
}
const clampTo = (x: number, wide: number): number => Math.min(wide, Math.max(0, x))
