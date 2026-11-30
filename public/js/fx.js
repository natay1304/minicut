// Превью цветовых ffmpeg-фильтров клипа (vfilters): разбираем знакомые фильтры и строим SVG-фильтр для <video>.
// Это приближение: eq, colorbalance, curves, hue (насыщенность) и vignette. Остальное в превью не видно, только в экспорте.

const SAMPLES = 33
const NS = 'http://www.w3.org/2000/svg'

// Точки встроенных пресетов ffmpeg curves (vf_curves.c).
const PRESETS = {
  darker: [
    [0, 0],
    [0.5, 0.4],
    [1, 1],
  ],
  lighter: [
    [0, 0],
    [0.4, 0.5],
    [1, 1],
  ],
  increase_contrast: [
    [0, 0],
    [0.149, 0.066],
    [0.831, 0.905],
    [0.905, 0.98],
    [1, 1],
  ],
  linear_contrast: [
    [0, 0],
    [0.305, 0.286],
    [0.694, 0.713],
    [1, 1],
  ],
  medium_contrast: [
    [0, 0],
    [0.286, 0.219],
    [0.639, 0.643],
    [1, 1],
  ],
  strong_contrast: [
    [0, 0],
    [0.301, 0.196],
    [0.592, 0.634],
    [0.686, 0.737],
    [1, 1],
  ],
  negative: [
    [0, 1],
    [1, 0],
  ],
}

const COLOR_FILTERS = new Set(['eq', 'colorbalance', 'curves', 'hue', 'vignette'])
const GEOMETRY_FILTERS = new Set(['scale', 'crop', 'setsar', 'setpts', 'fps', 'format', 'pad'])

const clamp01 = (n) => Math.min(1, Math.max(0, n))

function splitTop(text, sep) {
  const out = []
  let depth = 0
  let quote = ''
  let cur = ''
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = ''
      cur += ch
      continue
    }
    if (ch === "'" || ch === '"') quote = ch
    else if (ch === '(') depth += 1
    else if (ch === ')') depth -= 1
    if (ch === sep && depth <= 0) {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  if (cur.trim()) out.push(cur)
  return out
}

function parseArgs(text) {
  const args = {}
  const positional = []
  for (const part of splitTop(text, ':')) {
    const eq = part.indexOf('=')
    if (eq > 0)
      args[part.slice(0, eq).trim()] = part
        .slice(eq + 1)
        .trim()
        .replace(/^'|'$/g, '')
    else positional.push(part.trim())
  }
  return { args, positional }
}

function num(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function parsePoints(text) {
  const points = String(text)
    .split(/[\s|]+/)
    .map((pair) => pair.split('/').map(Number))
    .filter((pair) => pair.length === 2 && pair.every(Number.isFinite))
    .sort((a, b) => a[0] - b[0])
  if (!points.length) return null
  if (points[0][0] > 0) points.unshift([0, 0])
  if (points[points.length - 1][0] < 1) points.push([1, 1])
  return points
}

// Монотонная кубическая интерполяция по точкам кривой.
function curveFn(points) {
  const n = points.length
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  const d = []
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / Math.max(1e-6, xs[i + 1] - xs[i]))
  const m = [d[0]]
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2)
  m.push(d[n - 2])
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0
      m[i + 1] = 0
      continue
    }
    const a = m[i] / d[i]
    const b = m[i + 1] / d[i]
    const s = a * a + b * b
    if (s > 9) {
      const t = 3 / Math.sqrt(s)
      m[i] = t * a * d[i]
      m[i + 1] = t * b * d[i]
    }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0]
    if (x >= xs[n - 1]) return ys[n - 1]
    let i = 0
    while (x > xs[i + 1]) i += 1
    const h = xs[i + 1] - xs[i]
    const t = (x - xs[i]) / h
    const t2 = t * t
    const t3 = t2 * t
    return (
      (2 * t3 - 3 * t2 + 1) * ys[i] +
      (t3 - 2 * t2 + t) * h * m[i] +
      (-2 * t3 + 3 * t2) * ys[i + 1] +
      (t3 - t2) * h * m[i + 1]
    )
  }
}

/** Разбор цепочки: { ops, vignette, unsupported }. ops идут в порядке применения. */
export function parseFx(vfilters) {
  const ops = []
  let vignette = false
  let unsupported = false
  if (!vfilters || typeof vfilters !== 'string') return { ops, vignette, unsupported }
  for (const raw of splitTop(vfilters, ',')) {
    const eq = raw.indexOf('=')
    const name = (eq > 0 ? raw.slice(0, eq) : raw).trim()
    const { args, positional } = parseArgs(eq > 0 ? raw.slice(eq + 1) : '')
    if (name === 'eq') {
      const contrast = num(args.contrast ?? positional[0], 1)
      const brightness = num(args.brightness ?? positional[1], 0)
      const saturation = num(args.saturation, 1)
      const gamma = Math.max(0.1, num(args.gamma, 1))
      if (contrast !== 1 || brightness !== 0 || gamma !== 1) {
        const fn = (x) => clamp01((Math.pow(x, 1 / gamma) - 0.5) * contrast + 0.5 + brightness)
        ops.push({ kind: 'tone', fns: [fn, fn, fn] })
      }
      if (saturation !== 1) ops.push({ kind: 'sat', value: saturation })
    } else if (name === 'colorbalance') {
      const get = (key) => num(args[key], 0)
      const channel = (i) => {
        const s = get('rgb'[i] + 's')
        const m = get('rgb'[i] + 'm')
        const h = get('rgb'[i] + 'h')
        return (x) => clamp01(x + s * (1 - x) * (1 - x) + m * 4 * x * (1 - x) + h * x * x)
      }
      ops.push({ kind: 'tone', fns: [channel(0), channel(1), channel(2)] })
    } else if (name === 'curves') {
      const preset = args.preset ? PRESETS[args.preset] : null
      const master = preset || parsePoints(args.all ?? args.master ?? '')
      const per = ['r', 'g', 'b'].map((key) => parsePoints(args[key] ?? ''))
      if (!master && !per.some(Boolean)) unsupported = true
      else {
        const base = master ? curveFn(master) : (x) => x
        const fns = per.map((points) => {
          const own = points ? curveFn(points) : null
          return own ? (x) => own(base(x)) : base
        })
        ops.push({ kind: 'tone', fns })
      }
    } else if (name === 'hue') {
      if (args.s !== undefined) ops.push({ kind: 'sat', value: num(args.s, 1) })
      if (args.h !== undefined || args.H !== undefined) unsupported = true
    } else if (name === 'vignette') {
      vignette = true
    } else if (!GEOMETRY_FILTERS.has(name) && !COLOR_FILTERS.has(name)) {
      unsupported = true
    } else if (name === 'scale' && /\bt\b|\bn\b/.test(raw)) {
      unsupported = true // зум во времени в превью не показываем
    }
  }
  return { ops, vignette, unsupported }
}

let defs = null
const made = new Set()

function table(fn) {
  const values = []
  for (let i = 0; i < SAMPLES; i++) values.push(clamp01(fn(i / (SAMPLES - 1))).toFixed(4))
  return values.join(' ')
}

function ensureDefs() {
  if (defs) return defs
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('width', '0')
  svg.setAttribute('height', '0')
  svg.setAttribute('aria-hidden', 'true')
  svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden'
  defs = document.createElementNS(NS, 'defs')
  svg.append(defs)
  document.body.append(svg)
  return defs
}

function hash(text) {
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}

const cache = new Map()

/** { filter: 'url(#…)' | '', vignette: boolean, partial: boolean } для строки vfilters клипа. */
export function fxInfo(vfilters) {
  if (!vfilters) return { filter: '', vignette: false, partial: false }
  const hit = cache.get(vfilters)
  if (hit) return hit
  const { ops, vignette, unsupported } = parseFx(vfilters)
  let filter = ''
  if (ops.length && typeof document !== 'undefined') {
    const id = `fx-${hash(vfilters)}`
    if (!made.has(id)) {
      const el = document.createElementNS(NS, 'filter')
      el.setAttribute('id', id)
      el.setAttribute('color-interpolation-filters', 'sRGB')
      el.setAttribute('x', '0')
      el.setAttribute('y', '0')
      el.setAttribute('width', '1')
      el.setAttribute('height', '1')
      for (const op of ops) {
        if (op.kind === 'sat') {
          const m = document.createElementNS(NS, 'feColorMatrix')
          m.setAttribute('type', 'saturate')
          m.setAttribute('values', String(Math.max(0, op.value)))
          el.append(m)
        } else {
          const t = document.createElementNS(NS, 'feComponentTransfer')
          ;['R', 'G', 'B'].forEach((channel, i) => {
            const f = document.createElementNS(NS, `feFunc${channel}`)
            f.setAttribute('type', 'table')
            f.setAttribute('tableValues', table(op.fns[i]))
            t.append(f)
          })
          el.append(t)
        }
      }
      ensureDefs().append(el)
      made.add(id)
    }
    filter = `url(#${id})`
  }
  const info = { filter, vignette, partial: unsupported }
  cache.set(vfilters, info)
  return info
}
