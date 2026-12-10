import { existsSync, readdirSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as ops from '../ops.js'
import { OUTPUT_EXT, VIDEO_EXT, checkPath } from '../paths.js'
import { IMAGE_EXT } from '../ops/extend.js'

const MEDIA_EXT = new Set([...VIDEO_EXT, ...IMAGE_EXT])

const CLIP_PATCH_KEYS = [
  'scale',
  'x',
  'y',
  'region',
  'volume',
  'muted',
  'fadeIn',
  'fadeOut',
  'name',
  'start',
  'speed',
  'vfilters',
  'afilters',
]

// Операции, после которых показываем проект из result.name, а не тот, что был в запросе.
const NAV_OPS = new Set(['newProject', 'loadProject', 'closeProject', 'saveProjectAs'])

const clients = new Set()

// Слова расшифровки занимают много места и не нужны в каждом ответе: вместо них отдаём число слов.
// Сами слова берутся операцией getTranscript.
export function slimProject(project) {
  return {
    ...project,
    media: project.media.map((item) => {
      if (!item.words) return item
      const { words, ...rest } = item
      return { ...rest, wordCount: words.length }
    }),
  }
}

ops.on('project', (project) => broadcast('project', slimProject(project)))
ops.on('tabs', (info) => broadcast('tabs', info))
ops.on('matte-progress', (info) => broadcast('matte-progress', info))
ops.on('render-progress', (info) => broadcast('render-progress', info))
ops.on('render-log', (info) => broadcast('render-log', info))
ops.on('transcribe-progress', (info) => broadcast('transcribe-progress', info))

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  for (const res of clients) {
    try {
      res.write(payload)
    } catch {
      clients.delete(res)
    }
  }
}

export function closeClients() {
  for (const client of clients) client.end()
}

/**
 * Запрос работает с проектом из заголовка X-Project или параметра ?project=.
 * Без него — с активным проектом (так работали старые клиенты).
 */
export function projectScope(req, res, next) {
  const raw = req.get('x-project') || req.query.project
  if (typeof raw !== 'string' || !raw) return next()
  try {
    // заголовки HTTP не несут кириллицу, поэтому имя приходит в encodeURIComponent
    const name = decodeURIComponent(raw)
    ops.runIn(name, next)
  } catch (err) {
    next(err)
  }
}

export function mountApi(app) {
  app.use('/api', projectScope)

  app.get('/api/tabs', (_req, res) => {
    res.json(ops.tabsInfo())
  })

  app.get('/api/project', (_req, res) => {
    res.json(slimProject(ops.getProject()))
  })

  app.post('/api/import', async (req, res, next) => {
    try {
      res.json(await ops.importMedia(req.body?.path))
    } catch (err) {
      next(err)
    }
  })

  app.get('/api/browse', (req, res, next) => {
    try {
      res.json(listVideos(req.query.dir))
    } catch (err) {
      next(err)
    }
  })

  app.get('/api/complete', (req, res, next) => {
    try {
      res.json({ items: completePath(req.query.path) })
    } catch (err) {
      next(err)
    }
  })

  app.get('/api/events', (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    })
    res.write('\n')
    clients.add(res)
    const info = ops.tabsInfo()
    res.write(`event: tabs\ndata: ${JSON.stringify(info)}\n\n`)
    for (const name of info.open) {
      const project = ops.runIn(name, () => slimProject(ops.getProject()))
      res.write(`event: project\ndata: ${JSON.stringify(project)}\n\n`)
    }
    const timer = setInterval(() => res.write(': ping\n\n'), 15000)
    req.on('close', () => {
      clearInterval(timer)
      clients.delete(res)
    })
  })

  app.post('/api/op', async (req, res, next) => {
    try {
      const { op, args } = req.body ?? {}
      const result = await runOp(op, args)
      const target = NAV_OPS.has(op) && result?.name ? result.name : null
      const project = target
        ? ops.runIn(target, () => slimProject(ops.getProject()))
        : slimProject(ops.getProject())
      res.json({ project, result, tabs: ops.tabsInfo() })
    } catch (err) {
      next(err)
    }
  })

  app.post('/api/render', async (req, res, next) => {
    try {
      res.json(await ops.render(req.body ?? {}))
    } catch (err) {
      next(err)
    }
  })

  app.post('/api/render/cancel', async (_req, res, next) => {
    try {
      res.json(await ops.cancelRender())
    } catch (err) {
      next(err)
    }
  })

  app.post('/api/preview', async (_req, res, next) => {
    try {
      res.json(await ops.preview())
    } catch (err) {
      next(err)
    }
  })
}

export function mountApiFallback(app) {
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Не найдено' })
  })
}

function runOp(op, args) {
  if (typeof op !== 'string' || !op) throw new ops.OpError('Не указана операция')
  switch (op) {
    case 'importMedia':
      return ops.importMedia(field(args, 'path', 0))
    case 'addClip':
      return ops.addClip(
        field(args, 'mediaId', 0),
        field(args, 'in', 1),
        field(args, 'out', 2),
        field(args, 'index', 3),
        field(args, 'track', 4),
      )
    case 'split':
      return ops.split(field(args, 'clipId', 0), field(args, 't', 1), field(args, 'track', 2))
    case 'splitAt':
      return ops.splitAt(field(args, 't', 0) ?? field(args, 'timelineTime', 0), field(args, 'track', 1))
    case 'trim':
      return ops.trim(field(args, 'clipId', 0), trimBounds(args), field(args, 'track', 2))
    case 'remove':
      return ops.remove(field(args, 'clipId', 0), field(args, 'track', 1))
    case 'removeClips':
      return ops.removeClips(field(args, 'ids', 0) ?? field(args, 'clipIds', 0))
    case 'move':
      return ops.move(field(args, 'clipId', 0), field(args, 'newIndex', 1), field(args, 'track', 2))
    case 'setClip':
      return ops.setClip(field(args, 'clipId', 0), clipPatch(args))
    case 'setClips':
      return ops.setClips(field(args, 'clipIds', 0) ?? field(args, 'ids', 0), clipPatch(args))
    case 'ffmpegRun':
      return ops.ffmpegRun(objectArgs(args))
    case 'probe':
      return ops.probeFile(objectArgs(args))
    case 'frame':
      return ops.frame(objectArgs(args))
    case 'mediaFrame':
      return ops.mediaFrame(objectArgs(args))
    case 'ffmpegHelp':
      return ops.ffmpegHelp(objectArgs(args))
    case 'scaleSpeed':
      return ops.scaleSpeed(field(args, 'factor', 0))
    case 'addOverlayTrack':
      return ops.addOverlayTrack()
    case 'removeOverlayTrack':
      return ops.removeOverlayTrack(field(args, 'id', 0) ?? field(args, 'track', 0), field(args, 'force', 1) === true)
    case 'setTrack':
      return ops.setTrack(field(args, 'track', 0) ?? field(args, 'id', 0), objectArgs(args))
    case 'removeEmptyTracks':
      return ops.removeEmptyTracks()
    case 'moveClipToTrack':
      return ops.moveClipToTrack(field(args, 'clipId', 0), field(args, 'track', 1), field(args, 'start', 2))
    case 'getProject':
      return slimProject(ops.getProject())
    case 'undo':
      return ops.undo()
    case 'redo':
      return ops.redo()
    case 'speechState':
      return ops.speechState()
    case 'transcribe':
      return ops.transcribe(field(args, 'mediaId', 0), objectArgs(args))
    case 'cancelTranscribe':
      return ops.cancelTranscribe()
    case 'getTranscript':
      return ops.getTranscript(field(args, 'mediaId', 0), objectArgs(args))
    case 'findInTranscript':
      return ops.findInTranscript(field(args, 'query', 0), objectArgs(args))
    case 'findRepeats':
      return ops.findRepeats(field(args, 'mediaId', 0), objectArgs(args))
    case 'cutSourceRange':
      return ops.cutSourceRange(field(args, 'mediaId', 0), field(args, 'start', 1), field(args, 'end', 2))
    case 'joinClips':
      return ops.joinClips(objectArgs(args))
    case 'extendClip':
      return ops.extendClip(field(args, 'clipId', 0), objectArgs(args))
    case 'regenerateSubtitles':
      return ops.regenerateSubtitles(objectArgs(args))
    case 'clearTexts':
      return ops.clearTexts()
    case 'subtitlesFromTranscript':
      return ops.subtitlesFromTranscript(field(args, 'mediaId', 0), objectArgs(args))
    case 'detectSilence':
      return ops.detectSilence(field(args, 'mediaId', 0), silenceOpts(args))
    case 'removeSilence':
      return ops.removeSilence(objectArgs(args))
    case 'setCanvas':
      return ops.setCanvas(objectArgs(args))
    case 'addText':
      return ops.addText(objectArgs(args))
    case 'setText':
      return ops.setText(field(args, 'id', 0), textPatch(args))
    case 'removeText':
      return ops.removeText(field(args, 'id', 0))
    case 'setStyle':
      return ops.setStyle(field(args, 'name', 0), stylePatch(args))
    case 'importSubtitles':
      return ops.importSubtitles(field(args, 'path', 0))
    case 'importTranscript':
      return ops.importTranscript(field(args, 'mediaId', 0), field(args, 'words', 1))
    case 'listProjects':
      return ops.listProjects()
    case 'newProject':
      return ops.newProject(field(args, 'name', 0), navOptions(args))
    case 'loadProject':
      return ops.loadProject(field(args, 'name', 0), navOptions(args))
    case 'closeProject':
      return ops.closeProject(field(args, 'name', 0))
    case 'listTabs':
      return ops.tabsInfo()
    case 'saveProjectAs':
      return ops.saveProjectAs(field(args, 'name', 0))
    case 'render':
      return ops.render(renderOpts(args))
    case 'matte':
      return ops.matte(objectArgs(args))
    case 'matteState':
      return ops.matteState()
    case 'cancelMatte':
      return ops.cancelMatte()
    case 'preview':
      return ops.preview()
    case 'cancelRender':
      return ops.cancelRender()
    default:
      throw new ops.OpError(`Неизвестная операция: ${op}`)
  }
}

function field(args, name, index) {
  if (Array.isArray(args)) return args[index]
  if (args && typeof args === 'object') return args[name]
  return undefined
}

function navOptions(args) {
  const activate = field(args, 'activate', 1)
  return activate === false ? { activate: false } : {}
}

function objectArgs(args) {
  if (Array.isArray(args)) {
    if (args[0] == null) return {}
    if (typeof args[0] !== 'object') throw new ops.OpError('Параметры должны быть объектом')
    return args[0]
  }
  if (args && typeof args === 'object') return args
  return {}
}

function picked(args, keys, index) {
  if (Array.isArray(args)) {
    if (args[index] == null) return {}
    if (typeof args[index] !== 'object') throw new ops.OpError('Параметры должны быть объектом')
    return args[index]
  }
  if (!args || typeof args !== 'object') return {}
  if (args.patch && typeof args.patch === 'object') return args.patch
  const patch = {}
  for (const key of keys) {
    if (args[key] !== undefined) patch[key] = args[key]
  }
  return patch
}

function clipPatch(args) {
  return picked(args, CLIP_PATCH_KEYS, 1)
}

function textPatch(args) {
  return picked(args, ['start', 'end', 'text', 'style'], 1)
}

function stylePatch(args) {
  return picked(args, ['font', 'weight', 'size', 'color', 'x', 'y', 'align', 'shadow'], 1)
}

function trimBounds(args) {
  if (Array.isArray(args)) {
    if (args[1] == null) return {}
    if (typeof args[1] !== 'object') throw new ops.OpError('Границы trim должны быть объектом { in, out }')
    return args[1]
  }
  if (args && typeof args === 'object') return { in: args.in, out: args.out }
  return {}
}

function silenceOpts(args) {
  if (Array.isArray(args)) {
    if (args[1] == null) return {}
    if (typeof args[1] !== 'object') throw new ops.OpError('Параметры detectSilence должны быть объектом')
    return args[1]
  }
  if (args && typeof args === 'object') return { noiseDb: args.noiseDb, minDur: args.minDur }
  return {}
}

function renderOpts(args) {
  if (Array.isArray(args)) {
    if (args[0] == null) return {}
    if (typeof args[0] !== 'object') throw new ops.OpError('Параметры render должны быть объектом')
    return args[0]
  }
  if (args && typeof args === 'object') return args
  return {}
}

function listVideos(dir) {
  if (typeof dir !== 'string' || !dir.trim()) throw new ops.OpError('Не указана папка')
  const abs = checkPath(dir, { label: 'Папка' })
  if (!existsSync(abs)) throw new ops.OpError(`Папка не найдена: ${abs}`)
  if (!statSync(abs).isDirectory()) throw new ops.OpError('Это не папка')
  const files = readdirSync(abs, { withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
    .filter((entry) => MEDIA_EXT.has(path.extname(entry.name).toLowerCase()))
    .map((entry) => ({ name: entry.name, path: path.join(abs, entry.name) }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return { dir: abs, files }
}

/**
 * Подсказки для поля пути экспорта: подпапки и готовые видеофайлы, которые начинаются с введённого.
 * Пустой ввод даёт домашние папки. Вне разрешённых папок и скрытое не показываем.
 */
export function completePath(input) {
  const typed = typeof input === 'string' ? input : ''
  const home = os.homedir()
  let text = typed.startsWith('~') ? home + typed.slice(1) : typed
  if (!text.trim()) text = `${home}${path.sep}`
  const endsWithSep = /[\\/]$/.test(text)
  const dir = endsWithSep ? text : path.dirname(text)
  const prefix = endsWithSep ? '' : path.basename(text).toLowerCase()
  let abs
  try {
    abs = checkPath(dir, { label: 'Папка' })
    if (!existsSync(abs) || !statSync(abs).isDirectory()) return []
  } catch {
    return []
  }
  const items = []
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || !entry.name.toLowerCase().startsWith(prefix)) continue
    const full = path.join(abs, entry.name)
    if (entry.isDirectory()) items.push({ name: entry.name, path: full + path.sep, kind: 'dir' })
    else if (entry.isFile() && OUTPUT_EXT.has(path.extname(entry.name).toLowerCase()))
      items.push({ name: entry.name, path: full, kind: 'file' })
  }
  items.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1))
  return items.slice(0, 12)
}
