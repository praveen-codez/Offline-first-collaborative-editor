// The change of theme. Going dark, a wide brush paints the page; going light, an eraser rubs the paint off again. Both
// go from side to side, each time lower. The browser holds a picture of the old page still (a view transition), the
// new page shows through a shape that grows, and a canvas above both draws the tool and what it leaves behind.
const PAINT = 1450
const RUB = 1500
const FRAMES = 72
const STEP = 8 // pixels between two points of an edge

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
  const { edge, draw } = toDark ? paint(wide, high) : rub(wide, high)
  const duration = toDark ? PAINT : RUB
  let reveal: Animation | undefined
  change.ready.then(
    () => {
      const shapes = Array.from({ length: FRAMES + 1 }, (_, i) => ({ clipPath: shapeOf(edge, i / FRAMES, wide) }))
      const moving = (reveal = document.documentElement.animate(shapes, { duration, fill: 'both', pseudoElement: '::view-transition-new(root)' }))
      const pen = canvas.getContext('2d')!
      const [dark, light] = toDark ? [colours(), before] : [before, colours()]
      const frame = () => {
        const u = Number(moving.effect!.getComputedTiming().progress ?? 1)
        pen.setTransform(sharp, 0, 0, sharp, 0, 0)
        pen.clearRect(0, 0, wide, high)
        if (u >= 1 || !canvas.isConnected) return
        draw(pen, u, dark, light)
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

type Colours = Record<'desk' | 'main' | 'accent' | 'raised' | 'line', string>
function colours(): Colours {
  const style = getComputedStyle(document.documentElement)
  const read = (name: string) => style.getPropertyValue(`--${name}`).trim()
  return { desk: read('desk'), main: read('main'), accent: read('accent'), raised: read('raised'), line: read('line') }
}

/** The height, in pixels, above which the new page shows at `x`. `u` goes from 0 to 1. */
type Edge = (x: number, u: number) => number
interface Scene {
  edge: Edge
  draw: (pen: CanvasRenderingContext2D, u: number, dark: Colours, light: Colours) => void
}
function shapeOf(edge: Edge, u: number, wide: number): string {
  const points = ['0px -50px']
  for (let x = 0; x < wide + STEP; x += STEP) points.push(`${x}px ${edge(x, u).toFixed(1)}px`)
  return `polygon(${points.join()}, ${wide + STEP}px -50px)`
}
const between = (v: number, low: number, high: number): number => Math.min(high, Math.max(low, v))
const smooth = (v: number): number => between(v, 0, 1) ** 2 * (3 - 2 * between(v, 0, 1))
const random = (from: number, to: number): number => from + Math.random() * (to - from)

/** The path both tools take: `sweeps` times across the page, which is then done from the top to the bottom. */
function strokes(wide: number, high: number, sweeps: number) {
  const h = high / (sweeps - 1)
  // How far down the page is done at the left and at the right, after each sweep.
  const done: [left: number, right: number][] = [[-60, -60]]
  for (let i = 0; i < sweeps; i++) {
    const [left, right] = done[i]!
    done.push(i === 0 ? [0.75 * h, 1.25 * h] : i % 2 ? [left + 1.5 * h, right + 0.5 * h] : [left + 0.5 * h, right + 1.5 * h])
  }
  const REACH = 130 // a tool turns round beyond the sides
  const lineAt = (i: number, x: number) => done[i]![0] + (done[i]![1] - done[i]![0]) * between(x / wide, 0, 1)
  const wayOf = (sweep: number) => (sweep % 2 ? -1 : 1)
  const where = (u: number) => {
    const part = Math.min(sweeps - 0.0001, u * sweeps)
    const sweep = Math.floor(part)
    const way = wayOf(sweep)
    const along = -REACH + ((wide + 2 * REACH) * (1 - Math.cos(Math.PI * (part - sweep)))) / 2
    return { sweep, way, x: way > 0 ? along : wide - along, speed: Math.sin(Math.PI * (part - sweep)) }
  }
  /** When the tool passes `x` in this sweep, as a part of the whole time. */
  const timeAt = (sweep: number, x: number) => {
    const along = wayOf(sweep) > 0 ? x : wide - x
    return (sweep + Math.acos(1 - (2 * (along + REACH)) / (wide + 2 * REACH)) / Math.PI) / sweeps
  }
  /** Calls `strip` for each narrow part of the page that was done less than `lasts` ago. `age` goes from 0 to 1. */
  const behind = (u: number, lasts: number, strip: (x: number, sweep: number, age: number) => void) => {
    const now = where(u).sweep
    for (let sweep = Math.max(0, now - 1); sweep <= now; sweep++) {
      for (let x = 0; x < wide; x += STEP) {
        const age = (u - timeAt(sweep, x + STEP / 2)) / lasts
        if (age >= 0 && age < 1) strip(x, sweep, age)
      }
    }
  }
  return { h, lineAt, where, timeAt, behind }
}

/** A wide brush. The paint goes on wet, in aubergine, and dries into the dark page. */
function paint(wide: number, high: number): Scene {
  const SWEEPS = 4
  const DRIES = 0.3 // of the whole time
  const { h, lineAt, where, timeAt, behind } = strokes(wide, high, SWEEPS)
  const hairs = Array.from({ length: Math.ceil(wide / STEP) + 3 }, () => random(-5, 5)) // the uneven lower end of a stroke
  const runs = Array.from({ length: SWEEPS }, () => Array.from({ length: Math.round(wide / 230) }, () => ({ x: random(0, wide), half: random(8, 13), long: random(24, 90) })))
  const streaks = Array.from({ length: 34 }, () => ({ at: random(0.03, 0.97), thick: random(1, 4.5), long: random(0.35, 1), light: Math.random() < 0.55 }))
  const lower = (sweep: number, x: number, u: number) => {
    let line = lineAt(sweep + 1, x)
    for (const run of runs[sweep] ?? []) {
      const near = Math.abs(x - run.x) / run.half
      if (near < 2) line += run.long * smooth((u - timeAt(sweep, between(run.x, 0, wide))) / 0.3) * Math.exp(-(near ** 4))
    }
    return line
  }
  const edge: Edge = (x, u) => {
    if (u >= 1) return high + 60
    const now = where(u)
    const passed = smooth(((now.x - x) * now.way) / 30 + 0.5)
    const old = now.sweep ? lower(now.sweep - 1, x, u) : lineAt(0, x)
    return Math.max(old, old * (1 - passed) + lower(now.sweep, x, u) * passed) + hairs[Math.max(0, Math.round(x / STEP))]!
  }
  return {
    edge,
    draw(pen, u, dark, light) {
      const { sweep, way, x, speed } = where(u)
      pen.fillStyle = light.main
      behind(u, DRIES, (left, of, age) => {
        pen.globalAlpha = 0.94 * (1 - age) ** 1.4
        const top = of ? lineAt(of, left) - 14 : 0
        pen.fillRect(left, top, STEP, edge(left, u) - top)
      })
      // The marks of single hairs in the wet paint, and light on it.
      pen.lineCap = 'round'
      for (const { at, thick, long, light: bright } of streaks) {
        const end = x - way * long * wide * 0.42
        const height = (to: number) => Math.max(0, lineAt(sweep, to)) * (1 - at) + lineAt(sweep + 1, to) * at
        const fade = pen.createLinearGradient(x, 0, end, 0)
        fade.addColorStop(0, bright ? 'rgb(255 255 255 / 0.3)' : 'rgb(0 0 0 / 0.3)')
        fade.addColorStop(1, 'rgb(0 0 0 / 0)')
        pen.globalAlpha = 1
        pen.strokeStyle = fade
        pen.lineWidth = thick
        pen.beginPath()
        pen.moveTo(x, height(x))
        pen.lineTo(end, height(end))
        pen.stroke()
      }
      const top = Math.max(lineAt(sweep, x), lineAt(sweep + 1, x) - h * 1.5)
      const middle = (top + lineAt(sweep + 1, x)) / 2
      brush(pen, { x, y: middle, long: h * 1.12, way, lean: way * 0.1 * speed, paint: light.main, handle: dark.main, metal: light.accent, mark: light.raised })
    },
  }
}

interface Brush { x: number; y: number; long: number; way: number; lean: number; paint: string; handle: string; metal: string; mark: string }
/** Seen from above: the hairs drag behind, and the handle leans forward, the way it goes. */
function brush(pen: CanvasRenderingContext2D, { x, y, long, way, lean, paint, handle, metal, mark }: Brush): void {
  const s = long / 300
  pen.save()
  pen.translate(x, y)
  pen.rotate(lean)
  pen.scale(way * s, s)
  pen.shadowColor = 'rgb(0 0 0 / 0.42)'
  pen.shadowBlur = 30
  pen.shadowOffsetY = 18
  pen.fillStyle = handle
  pen.beginPath()
  pen.moveTo(84, -140)
  pen.bezierCurveTo(150, -140, 150, -46, 214, -30)
  pen.lineTo(392, -22)
  pen.bezierCurveTo(424, -20, 424, 20, 392, 22)
  pen.lineTo(214, 30)
  pen.bezierCurveTo(150, 46, 150, 140, 84, 140)
  pen.closePath()
  pen.fill()
  // The hairs, with uneven ends full of paint
  pen.fillStyle = paint
  pen.beginPath()
  pen.moveTo(44, -146)
  for (let i = 0; i <= 30; i++) pen.lineTo(-26 - 9 * Math.abs(Math.sin(i * 2.4)) - (i % 5) * 2, -150 + i * 10)
  pen.lineTo(44, 146)
  pen.closePath()
  pen.fill()
  pen.shadowColor = 'transparent'
  pen.strokeStyle = 'rgb(255 255 255 / 0.17)'
  pen.lineWidth = 1.6
  pen.beginPath()
  for (let i = 1; i < 30; i++) {
    pen.moveTo(40, -146 + i * 9.8)
    pen.lineTo(-16 - (i % 4) * 5, -150 + i * 10)
  }
  pen.stroke()
  const shine = pen.createLinearGradient(0, -148, 0, 148)
  shine.addColorStop(0, 'rgb(255 255 255 / 0.1)')
  shine.addColorStop(0.28, 'rgb(255 255 255 / 0.55)')
  shine.addColorStop(0.45, 'rgb(255 255 255 / 0)')
  shine.addColorStop(1, 'rgb(0 0 0 / 0.35)')
  for (const colour of [metal, shine]) {
    pen.fillStyle = colour
    pen.beginPath()
    pen.roundRect(38, -148, 50, 296, 5)
    pen.fill()
  }
  pen.fillStyle = 'rgb(0 0 0 / 0.28)'
  for (const line of [48, 76]) pen.fillRect(line, -148, 2.5, 296)
  pen.fillStyle = 'rgb(255 255 255 / 0.2)' // light along the upper side of the grip
  pen.beginPath()
  pen.roundRect(206, -21, 184, 8, 4)
  pen.fill()
  pen.fillStyle = 'rgb(0 0 0 / 0.35)' // the hole to hang it up by
  pen.beginPath()
  pen.arc(388, 0, 7, 0, Math.PI * 2)
  pen.fill()
  pen.translate(116, 0)
  pen.scale(way, 1) // or the logo would be a mirror image half of the time
  logo(pen, 58, mark, metal)
  pen.restore()
}

/** An eraser. For a moment it leaves smudges and crumbs behind. */
function rub(wide: number, high: number): Scene {
  const SWEEPS = 5
  const { h, lineAt, where, behind } = strokes(wide, high, SWEEPS)
  const rough = Array.from({ length: Math.ceil(wide / STEP) + 3 }, () => random(-5, 5)) // like chalk
  const edge: Edge = (x, u) => {
    if (u >= 1) return high + 60
    const now = where(u)
    const passed = smooth(((now.x - x) * now.way) / 46 + 0.5)
    return lineAt(now.sweep, x) * (1 - passed) + lineAt(now.sweep + 1, x) * passed + rough[Math.max(0, Math.round(x / STEP))]!
  }
  const smudges = Array.from({ length: 22 }, () => ({ at: random(0.04, 0.96), thick: random(3, 20), dark: random(0.12, 0.42) }))
  const crumbs = Array.from({ length: 130 }, () => {
    const born = Math.random() * 0.94
    const { x, sweep, way } = where(born)
    return { born, x, y: lineAt(sweep + 1, x) - Math.random() * h * 0.85, side: way * random(30, 270), up: random(40, 230), size: random(4, 13), spin: random(-5, 5), red: Math.random() < 0.3 }
  })
  return {
    edge,
    draw(pen, u, dark, light) {
      // What the first touch does not take off yet
      pen.fillStyle = dark.desk
      behind(u, 0.16, (left, of, age) => {
        const top = Math.max(0, lineAt(of, left))
        const deep = lineAt(of + 1, left) - top
        for (const { at, thick, dark: strength } of smudges) {
          pen.globalAlpha = strength * (1 - age) ** 1.6
          pen.fillRect(left, top + deep * at, STEP, thick)
        }
      })
      // The crumbs are little rolls, not chips.
      pen.lineCap = 'round'
      for (const { born, x, y, side, up, size, spin, red } of crumbs) {
        const age = ((u - born) * RUB) / 1000
        if (age < 0 || age > 0.8) continue
        pen.save()
        pen.translate(x + side * age, y - up * age + 900 * age ** 2)
        pen.rotate(spin * (1 + age * 3))
        pen.globalAlpha = 1 - (age / 0.8) ** 2
        pen.strokeStyle = red ? dark.main : dark.desk
        pen.lineWidth = size * 0.42
        pen.beginPath()
        pen.arc(0, 0, size * 0.7, 0.3, 2.4)
        pen.stroke()
        pen.restore()
      }
      pen.globalAlpha = 1
      const { x, sweep, way, speed } = where(u)
      const bottom = lineAt(sweep + 1, x)
      const top = Math.max(lineAt(sweep, x), bottom - h * 1.5)
      eraser(pen, { x, y: (top + bottom) / 2, long: h * 1.04, lean: way * (0.08 + 0.2 * speed), way, body: light.raised, sleeve: light.main, trim: light.accent, dirt: dark.desk })
    },
  }
}

interface Eraser { x: number; y: number; long: number; lean: number; way: number; body: string; sleeve: string; trim: string; dirt: string }
function eraser(pen: CanvasRenderingContext2D, { x, y, long, lean, way, body, sleeve, trim, dirt }: Eraser): void {
  const thick = Math.min(116, long * 0.5)
  pen.save()
  pen.translate(x, y)
  pen.rotate(lean)
  const part = (from: number, to: number, colour: string | CanvasGradient, corners: number | number[] = 0) => {
    pen.fillStyle = colour
    pen.beginPath()
    pen.roundRect(-thick / 2, from * long - long / 2, thick, (to - from) * long, corners)
    pen.fill()
  }
  pen.shadowColor = 'rgb(0 0 0 / 0.42)'
  pen.shadowBlur = 28
  pen.shadowOffsetY = 16
  part(0, 1, body, [16, 16, 26, 20]) // worn round at the end that rubs
  pen.shadowColor = 'transparent'
  // Grey where it touched the paint
  const worn = pen.createLinearGradient(way * (thick / 2), 0, way * (thick / 2 - 34), 0)
  worn.addColorStop(0, dirt)
  worn.addColorStop(1, 'rgb(0 0 0 / 0)')
  pen.globalAlpha = 0.4
  part(0, 1, worn, [16, 16, 26, 20])
  pen.globalAlpha = 1
  part(0.23, 0.77, sleeve)
  part(0.23, 0.285, trim)
  part(0.715, 0.77, trim)
  // Round like a real one: light on one side, shade on the other
  const round = pen.createLinearGradient(-thick / 2, 0, thick / 2, 0)
  round.addColorStop(0, 'rgb(255 255 255 / 0.22)')
  round.addColorStop(0.22, 'rgb(255 255 255 / 0.05)')
  round.addColorStop(1, 'rgb(0 0 0 / 0.22)')
  part(0, 1, round, [16, 16, 26, 20])
  logo(pen, thick * 0.55, body, trim)
  pen.restore()
}

/** The two strokes of the logo around the present place. */
function logo(pen: CanvasRenderingContext2D, size: number, one: string, other: string): void {
  pen.scale(size / 32, size / 32)
  pen.translate(-16, -16)
  pen.fillStyle = one
  pen.fill(new Path2D('M4 5h9l6 22h-6z'))
  pen.fillStyle = other
  pen.fill(new Path2D('M28 5h-9l-6 22h6z'))
}
