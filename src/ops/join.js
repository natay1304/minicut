// Склейка клипов главной дорожки в один файл: выбранные подряд идущие клипы (или все) рендерятся
// с их обрезкой, скоростью, громкостью и фильтрами в новый видеофайл, и на таймлайне заменяются одним клипом.
import { createHash } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { probe, render as ffmpegRender, round3 } from '../ffmpeg.js'
import { OUTPUT_EXT, checkPath } from '../paths.js'
import { commit, currentName, dataRoot, emit, getProject } from './history.js'
import { OpError, clipLength, findMedia, nextClipId, nextId } from './project.js'
import { planClip } from './render.js'
import { trackById } from './tracks.js'

const joining = new Set()

function selection(main, clipIds) {
  const ids = clipIds == null ? main.clips.map((clip) => clip.id) : clipIds
  if (!Array.isArray(ids) || ids.length < 2) throw new OpError('Для склейки нужно минимум два клипа')
  const unique = [...new Set(ids)]
  const indexes = unique.map((id) => {
    const index = main.clips.findIndex((clip) => clip.id === id)
    if (index < 0) throw new OpError(`Клип ${id} не найден на основной дорожке`)
    return index
  })
  indexes.sort((a, b) => a - b)
  for (let i = 1; i < indexes.length; i++) {
    if (indexes[i] !== indexes[i - 1] + 1) {
      throw new OpError('Клипы для склейки должны идти подряд на основной дорожке')
    }
  }
  return { first: indexes[0], count: indexes.length }
}

/**
 * Склеивает клипы main в один файл. clipIds — какие клипы (подряд идущие); без списка склеиваются все.
 * replace=false только создаёт файл и добавляет его в медиа, таймлайн не меняется.
 * output — куда сохранить файл (по умолчанию в папку данных); name — имя нового клипа.
 */
export async function joinClips(options = {}) {
  const owner = currentName()
  if (joining.has(owner)) throw new OpError('Склейка этого проекта уже выполняется')
  const project = getProject()
  const main = trackById(project, 'main')
  const { first, count } = selection(main, options.clipIds)
  const replace = options.replace == null ? true : options.replace
  if (typeof replace !== 'boolean') throw new OpError('replace должен быть true или false')
  const clips = main.clips.slice(first, first + count)
  const sourceIds = clips.map((clip) => clip.id)
  const name = String(options.name || 'Склейка').slice(0, 80)
  const canvas = project.canvas

  const signature = JSON.stringify([
    canvas.width,
    canvas.height,
    canvas.fps,
    main.muted === true,
    clips.map((clip) => {
      const media = findMedia(project.media, clip.mediaId)
      const mtime = existsSync(media.path) ? statSync(media.path).mtimeMs : 0
      return [media.path, mtime, { ...clip, id: undefined, name: undefined }]
    }),
  ])
  const output = options.output
    ? checkPath(options.output, { extensions: OUTPUT_EXT, label: 'Путь вывода' })
    : path.join(
        dataRoot(),
        'joined',
        `${createHash('sha1').update(signature).digest('hex').slice(0, 16)}.mp4`,
      )
  if (path.extname(output).toLowerCase() !== '.mp4' && path.extname(output).toLowerCase() !== '.mov') {
    throw new OpError('Склейка пишется в .mp4 или .mov')
  }
  const planned = clips.map((clip) => planClip(project, clip, output, false, main.muted === true))
  const duration = round3(clips.reduce((sum, clip) => sum + clipLength(clip), 0))

  joining.add(owner)
  try {
    if (options.output || !existsSync(output)) {
      emit('render-log', {
        project: owner,
        line: `${new Date().toLocaleTimeString('ru-RU')} Склейка: ${clips.length} клипов, ${duration.toFixed(1)} с`,
      })
      await ffmpegRender({
        output,
        width: canvas.width,
        height: canvas.height,
        fps: canvas.fps,
        crf: 16,
        preset: 'veryfast',
        audioBitrate: '192k',
        loudnorm: false,
        videoCodec: path.extname(output).toLowerCase() === '.mov' ? 'prores_ks' : 'libx264',
        videoBitrate: null,
        main: planned,
        overlays: [],
        duration,
        owner,
        textList: null,
      })
    }
  } catch (err) {
    if (err.cancelled) throw new OpError('Склейка отменена')
    if (err instanceof OpError) throw err
    throw new OpError(`Не удалось склеить клипы: ${err.message}`, 500)
  } finally {
    joining.delete(owner)
  }
  if (!existsSync(output)) throw new OpError('Склейка не создала файл', 500)
  const info = await probe(output)

  return commit((draft) => {
    const track = trackById(draft, 'main')
    const mediaId = nextId(draft.media, 'm')
    draft.media.push({
      id: mediaId,
      path: output,
      name,
      duration: info.duration,
      width: info.width,
      height: info.height,
      fps: info.fps,
      hasAudio: info.hasAudio,
    })
    if (!replace) return { mediaId, path: output, duration: info.duration, replaced: false }
    const at = track.clips.findIndex((clip) => clip.id === sourceIds[0])
    const same =
      at >= 0 && sourceIds.every((id, i) => (track.clips[at + i] ? track.clips[at + i].id === id : false))
    if (!same) throw new OpError('Клипы изменились во время склейки: файл создан, таймлайн не тронут')
    const clip = {
      id: nextClipId(draft),
      mediaId,
      in: 0,
      out: round3(info.duration),
      name,
      scale: 1,
      x: 0,
      y: 0,
      region: null,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    }
    track.clips.splice(at, sourceIds.length, clip)
    return { clipId: clip.id, mediaId, path: output, duration: info.duration, replaced: sourceIds }
  })
}
