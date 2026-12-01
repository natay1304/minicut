// Маска человека как операция проекта: считается в фоне (долго), результат ложится клипом
// на новую верхнюю оверлей-дорожку, поэтому графика на нижних дорожках оказывается «за человеком».
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { probe, round3 } from '../ffmpeg.js'
import {
  DEFAULT_MODEL,
  MODES,
  MatteError,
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

const MATTE_DIR = /[\\/]mattes[\\/]/

/**
 * Дорожка для маски: последовательные куски кладём на одну и ту же дорожку. Берём самую верхнюю
 * дорожку, где лежат только маски и новому клипу есть место; иначе заводим новую над всеми.
 */
function pickMatteTrack(draft, start, length) {
  const matteMedia = new Set(draft.media.filter((item) => MATTE_DIR.test(item.path)).map((item) => item.id))
  const free = draft.tracks
    .filter((track) => track.kind === 'free' && track.clips.length && overlayIndex(track.id))
    .filter((track) => track.clips.every((clip) => matteMedia.has(clip.mediaId)))
    .sort((a, b) => overlayIndex(b.id) - overlayIndex(a.id))
  const fits = (track) =>
    track.clips.every((clip) => {
      const from = clip.start ?? 0
      const to = from + clipLength(clip)
      return start >= to - 0.001 || start + length <= from + 0.001
    })
  const found = free.find(fits)
  if (found) return found
  const top = Math.max(0, ...draft.tracks.map((track) => overlayIndex(track.id) || 0))
  if (top >= OVERLAY_LIMIT) throw new OpError('Нет свободной оверлей-дорожки для маски (максимум 30)')
  const track = { id: overlayTrackId(top + 1), kind: 'free', clips: [] }
  draft.tracks.push(track)
  draft.tracks = sortProjectTracks(draft.tracks)
  return draft.tracks.find((item) => item.id === track.id)
}

/** Клип с маской: повторяет позицию, кадрирование, скорость и фильтры исходного клипа. */
export function placeMatte({ project, sourceId, file, info, label }) {
  return commit((draft) => {
    const found = findClipAnywhere(draft, sourceId)
    const source = found.clip
    const start = timelineStart(project, sourceId)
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
    // Файл маски покрывает исходный диапазон на скорости 1, а скорость клипа применяется поверх, как у исходного.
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
      start,
    }
    if (speedOf(source) !== 1) clip.speed = speedOf(source)
    if (source.vfilters) clip.vfilters = source.vfilters
    const track = pickMatteTrack(draft, start, clipLength(clip))
    draft.media.push(media)
    track.clips.push(clip)
    return { track: track.id, clip, media }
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

const MAX_CLIPS = 60

/** Всё, что нужно для одного клипа: диапазон, размеры, файл результата и подпись. */
function planClip(project, clipId, settings, owner) {
  const found = findClipAnywhere(project, clipId)
  const media = findMedia(project.media, found.clip.mediaId)
  if (!existsSync(media.path)) throw new OpError(`Файл не найден: ${media.path}`)
  const from = found.clip.in
  const to = found.clip.out
  const duration = round3(to - from)
  if (!(duration > 0.05)) throw new OpError(`Клип ${clipId} слишком короткий`)
  const { mode, model, size } = settings
  const fps = Math.max(1, Math.min(MAX_FPS, Math.round(media.fps || MAX_FPS)))
  const ext = mode === 'matte' ? 'mp4' : 'webm'
  const key = cacheKey({ media, from, to, fps, mode, model, size })
  const dir = path.join(dataRoot(), 'mattes')
  const base = `${owner}-${clipId}-${key}`
  return {
    clipId,
    media,
    from,
    duration,
    fps,
    frames: Math.max(1, Math.round(duration * fps)),
    output: path.join(dir, `${base}.${ext}`),
    partial: path.join(dir, `${base}.part.${ext}`),
    sizes: matteSizes(media.width, media.height, { size }),
    label: `${mode === 'matte' ? 'маска' : 'человек'} · ${found.clip.name || media.name}`,
  }
}

/**
 * Запускает вырезание человека из одного клипа (clipId) или из нескольких подряд (clipIds).
 * Считает в фоне, пока не закончит: ход смотрите в matteState. Результат каждого клипа: клип на оверлей-дорожке
 * над всеми. Последовательные куски ложатся на одну и ту же дорожку.
 * mode cutout: прозрачный .webm; mode matte: чёрно-белая маска.
 */
export async function matte(options = {}) {
  const ids = [
    ...new Set(Array.isArray(options.clipIds) && options.clipIds.length ? options.clipIds : [options.clipId]),
  ]
  if (!ids.length || ids.some((id) => typeof id !== 'string' || !id)) throw new OpError('Не указан clipId')
  if (ids.length > MAX_CLIPS) throw new OpError(`Не больше ${MAX_CLIPS} клипов за раз`)
  const mode = options.mode == null ? 'cutout' : String(options.mode)
  if (!MODES.includes(mode)) throw new OpError(`mode: ${MODES.join(' или ')}`)
  const model = options.model == null ? DEFAULT_MODEL : String(options.model)
  if (!validModel(model)) throw new OpError('Некорректное имя модели')
  const size = options.size == null ? 640 : Math.round(Number(options.size))
  if (!(size >= 160 && size <= 1280)) throw new OpError('size: от 160 до 1280 пикселей по длинной стороне')
  const status = matteStatus(model)
  if (!status.ready) throw new OpError(`Не установлено: ${status.missing.join(', ')}. ${status.hint}`, 424)
  if (running) throw new OpError(`Маска уже считается (клип ${running.clipId})`, 409, 'busy')

  const owner = currentName()
  const settings = { mode, model, size }
  const project = getProject()
  // Сначала планируем все клипы по порядку на таймлайне: так куски ложатся на дорожку подряд.
  const plans = ids
    .map((id) => planClip(project, id, settings, owner))
    .sort((a, b) => timelineStart(project, a.clipId) - timelineStart(project, b.clipId))
  const record = (data) => last.set(owner, { clips: ids, mode, ...data })
  const place = async (plan) => {
    const info = await probe(plan.output)
    return runIn(owner, () =>
      placeMatte({
        project: getProject(),
        sourceId: plan.clipId,
        file: plan.output,
        info,
        label: plan.label,
      }),
    )
  }

  if (plans.every((plan) => existsSync(plan.output))) {
    const placed = []
    for (const plan of plans) placed.push(await place(plan))
    record({ status: 'done', pct: 100, cached: true, placed })
    return { done: true, cached: true, placed }
  }

  mkdirSync(path.join(dataRoot(), 'mattes'), { recursive: true })
  const total = plans.reduce((sum, plan) => sum + plan.frames, 0)
  const job = {
    clipId: plans[0].clipId,
    clips: ids,
    project: owner,
    mode,
    frames: total,
    pct: 0,
    cancelled: false,
  }
  job.cancel = () => {
    job.cancelled = true
    job.stop?.()
  }
  running = job
  let lastPct = -1
  const report = (doneFrames, ratio, plan) => {
    job.pct = Math.min(100, Math.round(((doneFrames + ratio * plan.frames) / total) * 100))
    job.clipId = plan.clipId
    if (job.pct !== lastPct) {
      lastPct = job.pct
      emit('matte-progress', { project: owner, clipId: plan.clipId, pct: job.pct, status: 'running' })
    }
  }
  emit('matte-progress', { project: owner, clipId: job.clipId, pct: 0, status: 'running' })

  const background = (async () => {
    const placed = []
    let doneFrames = 0
    try {
      for (const plan of plans) {
        if (job.cancelled) throw new MatteError('Маска отменена', 'cancelled')
        if (!existsSync(plan.output)) {
          const args = matteArgs({
            source: plan.media.path,
            from: plan.from,
            duration: plan.duration,
            fps: plan.fps,
            work: plan.sizes.work,
            out: plan.sizes.out,
            mode,
            output: plan.partial,
          })
          const proc = runMatte({
            python: status.python,
            model,
            args,
            work: plan.sizes.work,
            frames: plan.frames,
            onProgress: (ratio) => report(doneFrames, ratio, plan),
          })
          job.stop = proc.handle.cancel
          try {
            await proc.done
          } catch (err) {
            rmSync(plan.partial, { force: true })
            throw err
          }
          renameSync(plan.partial, plan.output)
        }
        doneFrames += plan.frames
        placed.push(await place(plan))
      }
      record({ status: 'done', pct: 100, placed })
      emit('matte-progress', { project: owner, clipId: job.clipId, pct: 100, status: 'done' })
    } catch (err) {
      const cancelled = err.code === 'cancelled' || job.cancelled
      const message = cancelled ? 'Маска отменена' : String(err.message || err)
      record({ status: cancelled ? 'cancelled' : 'failed', error: message, placed })
      emit('matte-progress', {
        project: owner,
        clipId: job.clipId,
        pct: null,
        status: cancelled ? 'cancelled' : 'failed',
        error: message,
      })
    } finally {
      if (running === job) running = null
    }
  })()
  job.finished = background
  return { started: true, clips: plans.map((plan) => plan.clipId), mode, model, frames: total, size }
}

/** Что считается сейчас и чем закончилась последняя маска этого проекта. */
export function matteState() {
  return {
    ...matteStatus(),
    running: running
      ? {
          clipId: running.clipId,
          clips: running.clips,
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
