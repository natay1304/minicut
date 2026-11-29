// Маска человека как операция проекта: считается в фоне (долго), результат ложится клипом
// на новую верхнюю оверлей-дорожку, поэтому графика на нижних дорожках оказывается «за человеком».
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { probe, round3 } from '../ffmpeg.js'
import {
  DEFAULT_MODEL,
  MODES,
  matteArgs,
  matteSizes,
  matteStatus,
  runMatte,
  validModel,
} from '../matte/engine.js'
import { commit, currentName, dataRoot, emit, getProject, runIn } from './history.js'
import {
  OVERLAY_LIMIT,
  OpError,
  clipLength,
  findMedia,
  nextClipId,
  nextId,
  overlayIndex,
  overlayTrackId,
  sortProjectTracks,
  speedOf,
} from './project.js'
import { findClipAnywhere } from './tracks.js'

const MAX_FPS = 30
let running = null
const last = new Map()

/** Где клип начинается на таймлайне: для главной дорожки сумма длин предыдущих, для оверлея start. */
export function timelineStart(project, clipId) {
  for (const track of project.tracks) {
    const index = track.clips.findIndex((clip) => clip.id === clipId)
    if (index === -1) continue
    if (track.kind !== 'ripple') return round3(track.clips[index].start ?? 0)
    let acc = 0
    for (let i = 0; i < index; i++) acc += clipLength(track.clips[i])
    return round3(acc)
  }
  return 0
}

/** Клип с маской: ложится на новую дорожку над всеми, повторяет позицию, кадрирование и скорость исходного. */
export function placeMatte({ project, sourceId, file, info, label }) {
  return commit((draft) => {
    const found = findClipAnywhere(draft, sourceId)
    const source = found.clip
    const top = Math.max(0, ...draft.tracks.map((track) => overlayIndex(track.id) || 0))
    if (top >= OVERLAY_LIMIT) throw new OpError('Нет свободной оверлей-дорожки для маски (максимум 10)')
    const trackId = overlayTrackId(top + 1)
    draft.tracks.push({ id: trackId, kind: 'free', clips: [] })
    draft.tracks = sortProjectTracks(draft.tracks)
    const media = {
      id: nextId(draft.media, 'm'),
      path: file,
      name: path.basename(file),
      duration: info.duration,
      width: info.width,
      height: info.height,
      fps: info.fps,
      hasAudio: false,
    }
    draft.media.push(media)
    const clip = {
      id: nextClipId(draft),
      mediaId: media.id,
      in: 0,
      out: round3(Math.min(info.duration, source.out - source.in)),
      name: label,
      scale: source.scale,
      x: source.x,
      y: source.y,
      region: source.region ?? null,
      volume: 1,
      muted: true,
      fadeIn: 0,
      fadeOut: 0,
      start: timelineStart(project, sourceId),
    }
    if (speedOf(source) !== 1) clip.speed = speedOf(source)
    if (source.vfilters) clip.vfilters = source.vfilters
    draft.tracks.find((track) => track.id === trackId).clips.push(clip)
    return { track: trackId, clip, media }
  })
}

function cacheKey({ media, from, to, fps, mode, model, size }) {
  let stamp = ''
  try {
    const st = statSync(media.path)
    stamp = `${st.size}:${Math.round(st.mtimeMs)}`
  } catch {
    stamp = 'nofile'
  }
  return createHash('sha1')
    .update([media.path, stamp, from, to, fps, mode, model, size].join('|'))
    .digest('hex')
    .slice(0, 8)
}

/**
 * Запускает вырезание человека из клипа. Считает в фоне, пока не закончит: ход смотрите в matteState.
 * Результат — новый клип на верхней оверлей-дорожке (прозрачный .webm; mode matte — чёрно-белая маска).
 */
export async function matte(options = {}) {
  if (typeof options.clipId !== 'string' || !options.clipId) throw new OpError('Не указан clipId')
  const mode = options.mode == null ? 'cutout' : String(options.mode)
  if (!MODES.includes(mode)) throw new OpError(`mode: ${MODES.join(' или ')}`)
  const model = options.model == null ? DEFAULT_MODEL : String(options.model)
  if (!validModel(model)) throw new OpError('Некорректное имя модели')
  const size = options.size == null ? 640 : Math.round(Number(options.size))
  if (!(size >= 160 && size <= 1280)) throw new OpError('size: от 160 до 1280 пикселей по длинной стороне')
  const status = matteStatus(model)
  if (!status.ready) throw new OpError(`Не установлено: ${status.missing.join(', ')}. ${status.hint}`, 424)
  if (running) throw new OpError(`Маска уже считается (клип ${running.clipId})`, 409, 'busy')

  const project = getProject()
  const found = findClipAnywhere(project, options.clipId)
  const media = findMedia(project.media, found.clip.mediaId)
  if (!existsSync(media.path)) throw new OpError(`Файл не найден: ${media.path}`)
  const from = found.clip.in
  const to = found.clip.out
  const duration = round3(to - from)
  if (!(duration > 0.05)) throw new OpError('Клип слишком короткий')
  const fps = Math.max(1, Math.min(MAX_FPS, Math.round(media.fps || MAX_FPS)))
  const frames = Math.max(1, Math.round(duration * fps))
  const owner = currentName()
  const ext = mode === 'matte' ? 'mp4' : 'webm'
  const key = cacheKey({ media, from, to, fps, mode, model, size })
  const dir = path.join(dataRoot(), 'mattes')
  const output = path.join(dir, `${owner}-${found.clip.id}-${key}.${ext}`)
  const label = `${mode === 'matte' ? 'маска' : 'человек'} · ${found.clip.name || media.name}`

  const finish = async () => {
    const info = await probe(output)
    return runIn(owner, () =>
      placeMatte({ project: getProject(), sourceId: found.clip.id, file: output, info, label }),
    )
  }
  const record = (data) => {
    last.set(owner, { clipId: found.clip.id, mode, frames, ...data })
  }

  if (existsSync(output)) {
    const placed = await finish()
    record({ status: 'done', pct: 100, cached: true, output, ...placed })
    return { done: true, cached: true, output, ...placed }
  }

  mkdirSync(dir, { recursive: true })
  const partial = path.join(dir, `${owner}-${found.clip.id}-${key}.part.${ext}`)
  const sizes = matteSizes(media.width, media.height, { size })
  const args = matteArgs({
    source: media.path,
    from,
    duration,
    fps,
    work: sizes.work,
    out: sizes.out,
    mode,
    output: partial,
  })
  const job = { clipId: found.clip.id, project: owner, mode, frames, pct: 0, startedAt: Date.now() }
  running = job
  let lastPct = -1
  const progress = (ratio) => {
    job.pct = Math.round(ratio * 100)
    if (job.pct !== lastPct) {
      lastPct = job.pct
      emit('matte-progress', { project: owner, clipId: job.clipId, pct: job.pct, status: 'running' })
    }
  }
  emit('matte-progress', { project: owner, clipId: job.clipId, pct: 0, status: 'running' })
  const proc = runMatte({
    python: status.python,
    model,
    args,
    work: sizes.work,
    frames,
    onProgress: progress,
  })
  job.cancel = proc.handle.cancel

  const background = proc.done
    .then(async () => {
      renameSync(partial, output)
      const placed = await finish()
      record({ status: 'done', pct: 100, output, ...placed })
      emit('matte-progress', { project: owner, clipId: job.clipId, pct: 100, status: 'done' })
    })
    .catch((err) => {
      rmSync(partial, { force: true })
      const message = String(err.message || err)
      record({ status: err.code === 'cancelled' ? 'cancelled' : 'failed', error: message })
      emit('matte-progress', {
        project: owner,
        clipId: job.clipId,
        pct: null,
        status: err.code === 'cancelled' ? 'cancelled' : 'failed',
        error: message,
      })
    })
    .finally(() => {
      if (running === job) running = null
    })
  job.finished = background
  return { started: true, clipId: job.clipId, mode, model, frames, fps, output, size }
}

/** Что считается сейчас и чем закончилась последняя маска этого проекта. */
export function matteState() {
  return {
    ...matteStatus(),
    running: running
      ? {
          clipId: running.clipId,
          project: running.project,
          mode: running.mode,
          pct: running.pct,
          frames: running.frames,
        }
      : null,
    last: last.get(currentName()) ?? null,
  }
}

export function cancelMatte() {
  if (!running) throw new OpError('Маска сейчас не считается')
  running.cancel()
  return { cancelled: true }
}

export function stopMatte() {
  running?.cancel()
}

/** Для тестов: дождаться окончания фоновой задачи. */
export function matteIdle() {
  return running?.finished ?? Promise.resolve()
}
