// Точный кадр экспорта в паузе: если на плейхеде есть клип с ffmpeg-фильтрами (vfilters), поверх сцены показываем кадр,
// который сервер считает тем же графом, что и экспорт. Так неподвижный кадр в превью всегда совпадает с экспортом
// (на ходу превью приближённое: цвет через SVG, crop/pad/scale через CSS).
import { request } from './api.js'
import { clipOnTrackAt, locate, mainDuration, viewClip, visibleTracks } from './project-model.js'
import { state } from './state.js'

const DELAY = 300
const WIDTH = 720

let timer = 0
let token = 0
let shown = ''
const ids = new WeakMap()
let nextId = 1

function projectId(project) {
  if (!project) return 0
  if (!ids.has(project)) ids.set(project, nextId++)
  return ids.get(project)
}

function hasFilters() {
  const total = mainDuration()
  if (total > 0) {
    const loc = locate(Math.min(state.playhead, Math.max(total - 0.001, 0)))
    if (loc && viewClip(loc.clip).vfilters) return true
  }
  return visibleTracks().some((track) => {
    const clip = clipOnTrackAt(track, state.playhead)
    return Boolean(clip && viewClip(clip).vfilters)
  })
}

function hide(img) {
  token += 1
  shown = ''
  img.hidden = true
}

/** Вызывается при каждой перерисовке сцены: прячет точный кадр и, если надо, заказывает новый. */
export function refreshExactFrame() {
  const img = document.getElementById('exact-frame')
  if (!img) return
  clearTimeout(timer)
  const cropping = !document.getElementById('crop-layer')?.hidden
  if (state.playing || cropping || !state.project?.name || !hasFilters()) {
    hide(img)
    return
  }
  const time = Math.round(state.playhead * 1000) / 1000
  const key = `${state.project.name}|${time}|${projectId(state.project)}`
  if (key === shown) return
  hide(img)
  const mine = token
  timer = setTimeout(async () => {
    try {
      const data = await request('POST', '/api/op', { op: 'frame', args: { time, width: WIDTH } })
      const frame = data?.result
      if (mine !== token || !frame?.data) return
      img.src = `data:${frame.mimeType || 'image/jpeg'};base64,${frame.data}`
      shown = key
      img.hidden = false
    } catch {
      // нет кадра — остаётся приближённое превью
    }
  }, DELAY)
}
