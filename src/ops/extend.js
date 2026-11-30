// Удлинение клипа сверх длины файла: последний кадр замирает до нужной длительности (картинка и
// короткая анимация могут идти сколько нужно). Также превращает картинку в короткое видео для импорта.
import { createHash } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { probe, round3, runJob } from '../ffmpeg.js'
import { commit, currentName, dataRoot, getProject } from './history.js'
import { checkPath } from '../paths.js'
import { OpError, findMedia, importMedia as importVideo, mustNum, nextId } from './project.js'
import { findClipAnywhere } from './tracks.js'

export const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])
export const MAX_EXTEND = 1800
export const STILL_SECONDS = 5

const ALPHA_EXT = new Set(['.png', '.webp', '.gif'])

function key(...parts) {
  return createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 16)
}

function encodeArgs(alpha) {
  return alpha
    ? [
        '-c:v',
        'libvpx-vp9',
        '-pix_fmt',
        'yuva420p',
        '-b:v',
        '0',
        '-crf',
        '24',
        '-auto-alt-ref',
        '0',
        '-metadata:s:v:0',
        'alpha_mode=1',
      ]
    : [
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '16',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
      ]
}

/** Картинка → видеофайл на STILL_SECONDS секунд (прозрачность png/webp/gif сохраняется в webm). */
export async function stillVideo(imagePath) {
  const ext = path.extname(imagePath).toLowerCase()
  const alpha = ALPHA_EXT.has(ext)
  const st = statSync(imagePath)
  const output = path.join(
    dataRoot(),
    'stills',
    `${key(imagePath, st.size, st.mtimeMs, STILL_SECONDS)}.${alpha ? 'webm' : 'mp4'}`,
  )
  if (existsSync(output)) return output
  const vf = `scale=trunc(iw/2)*2:trunc(ih/2)*2,format=${alpha ? 'yuva420p' : 'yuv420p'}`
  const args = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-loop',
    '1',
    '-framerate',
    '30',
    '-i',
    imagePath,
    '-t',
    String(STILL_SECONDS),
    '-vf',
    vf,
    '-an',
    ...encodeArgs(alpha),
    output,
  ]
  await runJob(args, { output, owner: `still:${currentName()}` })
  return output
}

/**
 * Делает клип длиннее своего файла: строит новый файл (диапазон клипа + замороженный последний кадр,
 * звук добивается тишиной) и подменяет им источник клипа. Скорость, позиция и настройки клипа остаются.
 * duration — желаемая длина клипа в секундах исходного времени.
 */
export async function extendClip(clipId, options = {}) {
  const duration = round3(mustNum(options.duration, 'duration'))
  if (!(duration > 0) || duration > MAX_EXTEND) throw new OpError(`Длительность от 0 до ${MAX_EXTEND} с`)
  const project = getProject()
  const { clip } = findClipAnywhere(project, clipId)
  const media = findMedia(project.media, clip.mediaId)
  const length = round3(clip.out - clip.in)
  if (duration <= length + 0.001) throw new OpError(`Клип уже длиной ${length} с: укажите больше`)
  if (!existsSync(media.path)) throw new OpError(`Файл не найден: ${media.path}`)
  const extra = round3(duration - length)
  const alpha = /\.webm$/i.test(media.path)
  const output = path.join(
    dataRoot(),
    'extended',
    `${key(media.path, statSync(media.path).mtimeMs, clip.in, clip.out, duration)}.${alpha ? 'webm' : 'mp4'}`,
  )
  if (!existsSync(output)) {
    const args = [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      ...(alpha ? ['-c:v', 'libvpx-vp9'] : []),
      '-ss',
      String(clip.in),
      '-t',
      String(length),
      '-i',
      media.path,
      '-vf',
      `tpad=stop_mode=clone:stop_duration=${extra}`,
      ...(media.hasAudio ? ['-af', `apad=pad_dur=${extra}`] : ['-an']),
      '-t',
      String(duration),
      ...encodeArgs(alpha),
      ...(media.hasAudio ? ['-c:a', alpha ? 'libopus' : 'aac'] : []),
      output,
    ]
    try {
      await runJob(args, { output, owner: currentName() })
    } catch (err) {
      if (err.cancelled) throw new OpError('Удлинение отменено')
      throw new OpError(`Не удалось удлинить клип: ${err.message}`, 500)
    }
  }
  const info = await probe(output)
  return commit((draft) => {
    const found = findClipAnywhere(draft, clipId)
    const id = nextId(draft.media, 'm')
    draft.media.push({
      id,
      path: output,
      name: media.name,
      duration: info.duration,
      width: info.width,
      height: info.height,
      fps: info.fps,
      hasAudio: info.hasAudio,
    })
    found.clip.mediaId = id
    found.clip.in = 0
    found.clip.out = round3(Math.min(duration, info.duration))
    return { clipId, mediaId: id, duration: found.clip.out }
  })
}

/** Импорт видео или картинки: картинка превращается в 5-секундное видео, дальше её можно удлинить. */
export async function importMedia(filePath) {
  if (typeof filePath === 'string' && IMAGE_EXT.has(path.extname(filePath).toLowerCase())) {
    const abs = checkPath(filePath, { extensions: IMAGE_EXT, label: 'Картинка' })
    if (!existsSync(abs) || !statSync(abs).isFile()) throw new OpError(`Файл не найден: ${abs}`)
    let still
    try {
      still = await stillVideo(abs)
    } catch (err) {
      throw new OpError(`Не удалось прочитать картинку: ${err.message}`)
    }
    return importVideo(still, { name: path.basename(abs) })
  }
  return importVideo(filePath)
}
