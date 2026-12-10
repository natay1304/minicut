import { speedOf } from './clip-time.js'
import { refreshExactFrame } from './exact-frame.js'
import { fadeOpacity, fxInfo } from './fx.js'
import { placeImage } from './crop-math.js'
import { hooks } from './hooks.js'
import {
  canvasInfo,
  clipById,
  clipOnTrackAt,
  visibleTracks,
  locate,
  mainClips,
  mainDuration,
  mediaById,
  styleMap,
  texts,
  trackLabel,
  viewClip,
} from './project-model.js'
import {
  $,
  iconPause,
  iconPlay,
  overlayVideos,
  playBtn,
  speedEl,
  stageEmpty,
  stageMeta,
  state,
} from './state.js'

function frameRegion(clip) {
  const region = clip?.region
  if (!region || typeof region !== 'object') return null
  const x = Number(region.x)
  const y = Number(region.y)
  const w = Number(region.w)
  const h = Number(region.h)
  if (![x, y, w, h].every((n) => Number.isFinite(n)) || !(w > 0) || !(h > 0)) return null
  return { x, y, w, h }
}

function clearFrameBox(video) {
  video.style.left = ''
  video.style.top = ''
  video.style.right = ''
  video.style.bottom = ''
  video.style.width = ''
  video.style.height = ''
  video.style.clipPath = ''
  video.style.objectFit = ''
}

export function applyFrame(video, clip, localTime = null) {
  const media = clip ? mediaById(clip.mediaId) : null
  const fx = fxInfo(clip?.vfilters, media?.width || 0, media?.height || 0)
  video.style.filter = fx.filter
  if (!fx.fades.length) video.style.opacity = ''
  else if (localTime !== null) video.style.opacity = String(fadeOpacity(fx.fades, localTime))
  const scale = Number(clip?.scale ?? 1)
  const x = Number(clip?.x ?? 0)
  const y = Number(clip?.y ?? 0)
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1
  const safeX = Number.isFinite(x) ? x : 0
  const safeY = Number.isFinite(y) ? y : 0
  const canvas = state.project?.canvas
  if (!media?.width || !media?.height || !canvas?.width || !canvas?.height) {
    // Размеры неизвестны: старый способ без точного совпадения с экспортом.
    clearFrameBox(video)
    video.style.transform = `translate(${safeX * 100}%, ${safeY * 100}%) scale(${safeScale})`
    return
  }
  // Картинка кладётся так же, как в экспорте (см. placeImage): сначала vfilters (crop, pad, scale дают
  // промежуточный кадр), затем cover по области и окно области.
  const geom = fx.geom
  const frame = frameRegion(clip) || { x: 0, y: 0, w: 1, h: 1 }
  const image = placeImage(frame, { x: safeX, y: safeY }, safeScale, {
    mediaW: geom ? geom.W : media.width,
    mediaH: geom ? geom.H : media.height,
    canvasW: canvas.width,
    canvasH: canvas.height,
  })
  // Прямоугольник самого видео и видимая часть в долях холста.
  let box = { x: image.left, y: image.top, w: image.width, h: image.height }
  let visible = frame
  if (geom) {
    const toCanvas = (r) => ({
      x: image.left + (r.x / geom.W) * image.width,
      y: image.top + (r.y / geom.H) * image.height,
      w: (r.w / geom.W) * image.width,
      h: (r.h / geom.H) * image.height,
    })
    box = toCanvas(geom.S)
    const c = toCanvas(geom.C)
    const left = Math.max(frame.x, c.x)
    const top = Math.max(frame.y, c.y)
    const right = Math.min(frame.x + frame.w, c.x + c.w)
    const bottom = Math.min(frame.y + frame.h, c.y + c.h)
    visible = { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) }
  }
  const pct = (n) => `${n * 100}%`
  video.style.left = pct(box.x)
  video.style.top = pct(box.y)
  video.style.right = 'auto'
  video.style.bottom = 'auto'
  video.style.width = pct(box.w)
  video.style.height = pct(box.h)
  video.style.objectFit = 'fill'
  video.style.transform = 'none'
  // clip-path в координатах видео оставляет только видимое (отрицательный отступ: там поля).
  const inset = (n, size) => `${(n / size) * 100}%`
  const top = visible.y - box.y
  const left = visible.x - box.x
  const right = box.x + box.w - (visible.x + visible.w)
  const bottom = box.y + box.h - (visible.y + visible.h)
  video.style.clipPath = `inset(${inset(top, box.h)} ${inset(right, box.w)} ${inset(bottom, box.h)} ${inset(left, box.w)})`
}

function speedTag(clip) {
  const speed = Math.round(speedOf(clip) * 1000) / 1000
  const m = clip ? mediaById(clip.mediaId) : null
  const fx =
    clip?.vfilters && fxInfo(clip.vfilters, m?.width || 0, m?.height || 0).partial
      ? ' · часть фильтра видна только в экспорте'
      : ''
  return `${speed === 1 ? '' : ` ×${speed}`}${fx}`
}

export function paintCanvas() {
  const total = mainDuration()
  if (total > 0) {
    const loc = locate(Math.min(state.playhead, Math.max(total - 0.001, 0)))
    if (loc) {
      const view = viewClip(loc.clip)
      applyFrame(hooks.frontVideo(), view, loc.local)
      hooks.frontVideo().muted = Boolean(view.muted)
    }
    $('fx-vignette').hidden = !(loc && fxInfo(viewClip(loc.clip).vfilters).vignette)
  } else $('fx-vignette').hidden = true
  const overs = []
  for (const track of visibleTracks()) {
    const clip = clipOnTrackAt(track, state.playhead)
    const video = overlayVideos.get(track.id)
    if (clip && video && video.dataset.clipId === clip.id) {
      const view = viewClip(clip)
      applyFrame(video, view, state.playhead - (clip.start || 0))
      video.muted = Boolean(view.muted ?? true)
    }
    if (clip) overs.push(clip)
  }
  paintCaptions()
  const loc = total > 0 ? locate(Math.min(state.playhead, Math.max(total - 0.001, 0))) : null
  const parts = []
  if (loc) {
    const media = mediaById(loc.clip.mediaId)
    parts.push(`${loc.clip.name || media?.name || loc.clip.id}${speedTag(loc.clip)}`)
  }
  for (const over of overs)
    parts.push(
      `${trackLabel(clipById(over.id)?.track.id || 'overlay')}: ${over.name || mediaById(over.mediaId)?.name || over.id}${speedTag(over)}`,
    )
  stageMeta.textContent = parts.join(' · ')
  const hasVisual =
    mainClips().length > 0 || visibleTracks().some((track) => track.clips.length) || texts().length > 0
  stageEmpty.hidden = hasVisual
  hooks.syncCrop?.()
  refreshExactFrame()
}

export function paintCaptions() {
  const box = $('canvas-box')
  const height = box.clientHeight
  const active = texts().filter((text) => state.playhead >= text.start && state.playhead < text.end)
  const key = JSON.stringify({
    height,
    preview: state.previewStyle,
    styles: styleMap(),
    active: active.map((text) => [text.id, text.text, text.style, text.start, text.end]),
  })
  if (key === state.captionKey) return
  state.captionKey = key
  const layer = $('captions')
  layer.replaceChildren()
  const canvas = canvasInfo()
  const scale = height > 0 && canvas.height > 0 ? height / canvas.height : 1
  for (const text of active) {
    const style = hooks.activeStyle(text.style || 'sub')
    const el = document.createElement('div')
    el.className = 'caption'
    el.textContent = text.text
    const align = style.align || 'center'
    const ax = align === 'left' ? '0%' : align === 'right' ? '-100%' : '-50%'
    el.style.left = `${(Number(style.x) || 0) * 100}%`
    el.style.top = `${(Number(style.y) || 0) * 100}%`
    el.style.transform = `translate(${ax}, -50%)`
    el.style.textAlign = align
    el.style.fontFamily = style.font || 'sans-serif'
    el.style.fontWeight = String(style.weight || 700)
    el.style.fontSize = `${(Number(style.size) || 62) * scale}px`
    el.style.color = style.color || '#F3E9DC'
    const shadow = style.shadow || {}
    el.style.textShadow = `${(Number(shadow.dx) || 0) * scale}px ${(Number(shadow.dy) || 0) * scale}px ${(Number(shadow.blur) || 0) * scale}px ${shadow.color || '#000'}`
    layer.append(el)
  }
}

export function paintTransport() {
  const playing = state.playing
  iconPlay.hidden = playing
  iconPause.hidden = !playing
  playBtn.setAttribute('aria-label', playing ? 'Пауза' : 'Воспроизведение')
  if (!playing || state.shuttle === 0) {
    speedEl.hidden = true
    return
  }
  speedEl.hidden = false
  const rate = Math.abs(state.shuttle)
  speedEl.textContent = `${state.shuttle < 0 ? '−' : ''}${rate}×`
}

export function mediaUrl(id) {
  return `/media/${encodeURIComponent(id)}?project=${encodeURIComponent(state.project.name)}`
}
