// Маска человека: поиск окружения (python + rembg + модель) и конвейер ffmpeg → python → ffmpeg.
// Окружение лежит в папке пользователя (MINICUT_HOME/matte), как и модели речи.
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const DEFAULT_MODEL = 'u2net_human_seg'
export const MODES = ['cutout', 'matte']
const WORKER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'matte.py')

export class MatteError extends Error {
  constructor(message, code = 'matte_error', status = 400) {
    super(message)
    this.name = 'MatteError'
    this.code = code
    this.status = status
  }
}

export function matteHome() {
  const base = process.env.MINICUT_HOME
    ? path.resolve(process.env.MINICUT_HOME)
    : path.join(os.homedir(), '.minicut')
  return path.join(base, 'matte')
}

export const modelsDir = () => path.join(matteHome(), 'models')
export const venvDir = () => path.join(matteHome(), 'venv')

export function venvPython() {
  return process.platform === 'win32'
    ? path.join(venvDir(), 'Scripts', 'python.exe')
    : path.join(venvDir(), 'bin', 'python')
}

// rembg кладёт модель в разные подпапки в зависимости от версии: ищем файл <имя>.onnx вглубь.
export function modelFile(name = DEFAULT_MODEL, root = modelsDir(), depth = 3) {
  if (depth < 0 || !existsSync(root)) return null
  let entries
  try {
    entries = readdirSync(root, { withFileTypes: true })
  } catch {
    return null
  }
  const hit = entries.find((entry) => entry.isFile() && entry.name === `${name}.onnx`)
  if (hit) return path.join(root, hit.name)
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const found = modelFile(name, path.join(root, entry.name), depth - 1)
    if (found) return found
  }
  return null
}

function isFile(file) {
  try {
    return statSync(file).isFile()
  } catch {
    return false
  }
}

export function validModel(name) {
  return typeof name === 'string' && /^[\w.-]+$/.test(name)
}

export function setupHint() {
  return 'Выполните в папке minicut: npm run setup:matte (поставит python-окружение с rembg и скачает модель, около 0,3 ГБ).'
}

export function matteStatus(model = DEFAULT_MODEL) {
  const fromEnv = process.env.MINICUT_MATTE_PYTHON
  const python = fromEnv ? (isFile(fromEnv) ? fromEnv : null) : isFile(venvPython()) ? venvPython() : null
  const modelPath = modelFile(model)
  const missing = []
  if (!python) missing.push('python-окружение с rembg')
  if (!modelPath) missing.push(`модель ${model}`)
  return {
    ready: missing.length === 0,
    python,
    model: modelPath,
    missing,
    hint: missing.length ? setupHint() : null,
  }
}

const even = (n) => Math.max(2, Math.round(n / 2) * 2)

/** Размеры: рабочий (для нейросети) и выходной (как в исходнике, но не больше maxSide по длинной стороне). */
export function matteSizes(width, height, { size = 640, maxSide = 1920 } = {}) {
  const fit = (limit) => {
    const k = Math.min(1, limit / Math.max(width, height))
    return { width: even(width * k), height: even(height * k) }
  }
  return { work: fit(size), out: fit(maxSide) }
}

const quiet = ['-hide_banner', '-loglevel', 'error']

/** Аргументы двух вызовов ffmpeg: декодер (кадры RGB в python) и кодировщик (исходник + маска → файл). */
export function matteArgs({ source, from, duration, fps, work, out, mode, output }) {
  const range = ['-ss', String(from), '-t', String(duration)]
  const decode = [
    ...quiet,
    ...range,
    '-i',
    source,
    '-an',
    '-vf',
    `fps=${fps},scale=${work.width}:${work.height}:flags=area`,
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgb24',
    'pipe:1',
  ]
  const alphaIn = [
    '-f',
    'rawvideo',
    '-pix_fmt',
    'gray',
    '-s',
    `${work.width}x${work.height}`,
    '-r',
    String(fps),
  ]
  const scaleAlpha = `scale=${out.width}:${out.height}:flags=bicubic,format=gray`
  let encode
  if (mode === 'matte') {
    encode = [
      ...quiet,
      '-y',
      ...alphaIn,
      '-i',
      'pipe:0',
      '-vf',
      `${scaleAlpha},format=yuv420p`,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '18',
      '-an',
      output,
    ]
  } else {
    encode = [
      ...quiet,
      '-y',
      ...range,
      '-i',
      source,
      ...alphaIn,
      '-i',
      'pipe:0',
      '-filter_complex',
      `[0:v]fps=${fps},scale=${out.width}:${out.height}:flags=bicubic,setsar=1[c];[1:v]${scaleAlpha}[a];[c][a]alphamerge,format=yuva420p[v]`,
      '-map',
      '[v]',
      '-shortest',
      '-c:v',
      'libvpx-vp9',
      '-pix_fmt',
      'yuva420p',
      '-b:v',
      '0',
      '-crf',
      '32',
      '-deadline',
      'realtime',
      '-cpu-used',
      '5',
      '-row-mt',
      '1',
      '-auto-alt-ref',
      '0',
      '-an',
      output,
    ]
  }
  return { decode, encode }
}

/**
 * Считает маску: ffmpeg режет и уменьшает кадры, python (rembg) вырезает человека, второй ffmpeg
 * склеивает исходник с маской. handle.cancel() останавливает всё. onProgress(доля 0..1).
 */
export function runMatte({ python, model, args, work, frames, onProgress }) {
  const env = { ...process.env, U2NET_HOME: modelsDir(), PYTHONUNBUFFERED: '1' }
  const decoder = spawn('ffmpeg', args.decode, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  const worker = spawn(python, [WORKER, String(work.width), String(work.height), model], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env,
    windowsHide: true,
  })
  const encoder = spawn('ffmpeg', args.encode, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true })
  const children = [decoder, worker, encoder]
  const logs = new Map(children.map((child) => [child, '']))
  const handle = { cancelled: false, cancel: null }
  const kill = () => {
    for (const child of children)
      if (child.exitCode == null && child.signalCode == null) child.kill('SIGKILL')
  }
  handle.cancel = () => {
    handle.cancelled = true
    kill()
  }

  const frameBytes = work.width * work.height
  let bytes = 0
  decoder.stdout.pipe(worker.stdin)
  worker.stdout.on('data', (chunk) => {
    bytes += chunk.length
    if (onProgress) onProgress(Math.min(1, bytes / frameBytes / Math.max(1, frames)))
  })
  worker.stdout.pipe(encoder.stdin)
  for (const stream of [worker.stdin, encoder.stdin]) stream.on('error', () => {})
  for (const child of children) {
    child.stderr.on('data', (chunk) => logs.set(child, (logs.get(child) + chunk).slice(-4000)))
  }

  const done = new Promise((resolve, reject) => {
    let left = children.length
    let failed = false
    const fail = (message, code) => {
      if (failed) return
      failed = true
      kill()
      reject(handle.cancelled ? new MatteError('Маска отменена', 'cancelled') : new MatteError(message, code))
    }
    children.forEach((child) => {
      child.on('error', (err) =>
        fail(err.code === 'ENOENT' ? `${err.path || 'программа'} не найдена` : err.message, 'spawn_failed'),
      )
      child.on('close', (code) => {
        if (code !== 0 && !failed) {
          const who = child === worker ? 'rembg' : 'ffmpeg'
          const tail = logs.get(child).trim().split('\n').slice(-5).join('\n')
          fail(`${who} завершился с кодом ${code}${tail ? `: ${tail}` : ''}`, 'process_failed')
        }
        left -= 1
        if (left === 0 && !failed) resolve()
      })
    })
  })
  return { done, handle }
}
