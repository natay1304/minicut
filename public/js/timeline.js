import { postOp, setStatus } from './api.js'
import { NEW_TRACK } from './timeline-const.js'
import { clipLength, formatSpeed, speedOf } from './clip-time.js'
import { hooks } from './hooks.js'
import {
  clipById,
  clipColor,
  displayTracks,
  freeTracks,
  mainClips,
  mediaById,
  overlayIndex,
  texts,
  timelineSpan,
  trackLabel,
} from './project-model.js'
import {
  $,
  durationEl,
  gutter,
  gutterScroll,
  playhead,
  ruler,
  state,
  timelineInner,
  timelineScroll,
  timecodeEl,
  trackRows,
  zoomInput,
} from './state.js'
import { cueRange } from './timeline-cues.js'
import { ZOOM_MAX, ZOOM_MIN, clamp, formatRuler, formatTime, round3 } from './util.js'

function contentX(clientX) {
  return clientX - timelineInner.getBoundingClientRect().left
}

export function timeFromClientX(clientX) {
  return Math.max(0, contentX(clientX) / state.zoom)
}

export function pointInTimeline(clientX, clientY) {
  const rect = timelineInner.getBoundingClientRect()
  return { x: clientX - rect.left, y: clientY - rect.top }
}

function lengthPx(inn, out, speed, zoom) {
  return Math.max(0, clipLength({ in: inn, out, speed }) * zoom)
}

export function buildMainItems() {
  const zoom = state.zoom
  const drag = state.drag
  const items = []
  let x = 0
  for (const clip of mainClips()) {
    if (drag?.type === 'move' && drag.id === clip.id) continue
    let inn = clip.in
    let out = clip.out
    const speed = speedOf(clip)
    let left = x
    const trimming = drag?.type === 'trim' && drag.trackId === 'main' && drag.id === clip.id
    if (trimming) {
      inn = drag.in
      out = drag.out
      if (drag.edge === 'in') left = x + ((drag.in - drag.origIn) / speed) * zoom
    }
    const width = lengthPx(inn, out, speed, zoom)
    items.push({ clip, in: inn, out, left, width })
    if (trimming && drag.edge === 'in') x += lengthPx(drag.origIn, drag.origOut, speed, zoom)
    else x += width
  }
  return items
}

export function buildFreeItems(track) {
  const zoom = state.zoom
  const drag = state.drag
  const draggingHere = drag?.type === 'overlay-move' && drag.targetTrack === track.id
  const clips = track.clips.filter((clip) => {
    if (drag?.type === 'overlay-move' && drag.id === clip.id && drag.targetTrack !== track.id) return false
    return true
  })
  const items = clips.map((clip) => {
    let inn = clip.in
    let out = clip.out
    let start = clip.start || 0
    const speed = speedOf(clip)
    if (drag && drag.id === clip.id && (drag.type === 'trim' || drag.type === 'overlay-move')) {
      inn = drag.in
      out = drag.out
      start = drag.start
    }
    return {
      clip,
      in: inn,
      out,
      start,
      left: start * zoom,
      width: lengthPx(inn, out, speed, zoom),
    }
  })
  if (draggingHere && !track.clips.some((clip) => clip.id === drag.id)) {
    const clip = clipById(drag.id)?.clip
    if (clip) {
      items.push({
        clip,
        in: drag.in,
        out: drag.out,
        start: drag.start,
        left: drag.start * zoom,
        width: lengthPx(drag.in, drag.out, speedOf(clip), zoom),
      })
    }
  }
  return items
}

function renderAddTrack() {
  const select = $('add-track')
  const ids = ['main', ...freeTracks().map((track) => track.id)]
  const signature = ids.join('|')
  const current = ids.includes(select.value) ? select.value : 'main'
  if (select.dataset.signature !== signature) {
    select.replaceChildren()
    for (const id of ids) {
      const option = document.createElement('option')
      option.value = id
      option.textContent = id === 'main' ? 'V1 · Main' : `${trackLabel(id)} · Overlay`
      select.append(option)
    }
    select.dataset.signature = signature
  }
  select.value = current
  $('add-overlay-track').disabled = freeTracks().length >= 30
}

function syncRuler() {
  ruler.style.transform = `translateX(${-timelineScroll.scrollLeft}px)`
  if (gutterScroll) gutterScroll.scrollTop = timelineScroll.scrollTop
}

export function renderTimeline() {
  const scrollLeft = timelineScroll.scrollLeft
  const scrollTop = timelineScroll.scrollTop
  const rows = displayTracks().map((track) => ({
    track,
    items: track.id === 'main' ? buildMainItems() : buildFreeItems(track),
  }))
  let content = Math.max(timelineSpan() * state.zoom, state.zoom)
  for (const row of rows) {
    for (const item of row.items) content = Math.max(content, item.left + item.width)
  }
  const cues = texts()
  for (const cue of cues) content = Math.max(content, cueRange(cue).end * state.zoom)
  const width = Math.max(timelineScroll.clientWidth || 0, content + 48)
  timelineInner.style.width = `${width}px`
  ruler.style.width = `${width}px`
  renderRuler(width)
  trackRows.replaceChildren()
  gutter.replaceChildren()
  const dropId = state.drag?.type === 'overlay-move' ? state.drag.targetTrack : null
  {
    // Строка «новая дорожка» над всеми: клик добавляет дорожку, клип, брошенный сюда, создаёт её.
    const el = document.createElement('div')
    el.className = 'track track-new'
    el.dataset.track = NEW_TRACK
    if (dropId === NEW_TRACK) el.classList.add('is-drop')
    el.textContent = dropId === NEW_TRACK ? 'Отпустите: клип уйдёт на новую дорожку' : '+ новая дорожка'
    el.addEventListener('pointerdown', (event) => event.stopPropagation())
    el.addEventListener('click', () => $('add-overlay-track').click())
    trackRows.append(el)
    const label = document.createElement('div')
    label.className = 'gutter-track gutter-new'
    if (dropId === NEW_TRACK) label.classList.add('is-drop')
    label.textContent = '+'
    gutter.append(label)
  }
  for (const row of rows) {
    const el = document.createElement('div')
    el.className = row.track.id === 'main' ? 'track' : 'track track-overlay'
    el.dataset.track = row.track.id
    if (row.track.hidden) el.classList.add('is-hidden')
    if (dropId === row.track.id) el.classList.add('is-drop')
    const empty = !row.items.length && !(state.drag?.type === 'move' && row.track.id === 'main')
    renderTrack(el, row.items, empty)
    el.addEventListener('pointerdown', (event) => hooks.startBackground(event))
    trackRows.append(el)

    const label = document.createElement('div')
    label.className = 'gutter-track'
    if (dropId === row.track.id) label.classList.add('is-drop')
    const name = document.createElement('span')
    name.textContent = trackLabel(row.track.id)
    label.append(name)
    const index = overlayIndex(row.track.id)
    if (row.track.hidden) label.classList.add('is-hidden')
    if (row.track.muted) label.classList.add('is-muted')
    {
      const mute = document.createElement('button')
      mute.type = 'button'
      mute.className = 'track-mute'
      mute.setAttribute('aria-pressed', String(Boolean(row.track.muted)))
      mute.textContent = row.track.muted ? '🔇' : '🔊'
      mute.title = row.track.muted ? 'Вернуть звук дорожки' : 'Убрать звук дорожки'
      mute.setAttribute(
        'aria-label',
        `${row.track.muted ? 'Вернуть звук' : 'Убрать звук'}: ${trackLabel(row.track.id)}`,
      )
      mute.addEventListener('pointerdown', (event) => event.stopPropagation())
      mute.addEventListener('click', () => {
        void postOp('setTrack', { track: row.track.id, muted: !row.track.muted }).catch(() => {})
      })
      label.append(mute)
    }
    if (index) {
      const eye = document.createElement('button')
      eye.type = 'button'
      eye.className = 'track-eye'
      eye.setAttribute('aria-pressed', String(Boolean(row.track.hidden)))
      eye.textContent = row.track.hidden ? '○' : '●'
      eye.title = row.track.hidden ? 'Показать дорожку' : 'Скрыть дорожку (не попадёт в превью и экспорт)'
      eye.setAttribute(
        'aria-label',
        `${row.track.hidden ? 'Показать' : 'Скрыть'} ${trackLabel(row.track.id)}`,
      )
      eye.addEventListener('pointerdown', (event) => event.stopPropagation())
      eye.addEventListener('click', () => {
        void postOp('setTrack', { track: row.track.id, hidden: !row.track.hidden }).catch(() => {})
      })
      label.append(eye)
    }
    if (index && index > 1) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'track-remove'
      button.textContent = '×'
      button.title = 'Удалить дорожку'
      button.setAttribute('aria-label', `Удалить ${trackLabel(row.track.id)}`)
      button.addEventListener('pointerdown', (event) => event.stopPropagation())
      button.addEventListener('click', () => {
        const count = row.track.clips.length
        if (count && !window.confirm(`Удалить ${trackLabel(row.track.id)} вместе с клипами (${count})?`)) return
        void postOp('removeOverlayTrack', { id: row.track.id, force: true }).catch(() => {})
      })
      label.append(button)
    }
    gutter.append(label)
  }
  if (cues.length) {
    const el = document.createElement('div')
    el.className = 'track track-overlay track-cues'
    el.dataset.track = 'cues'
    for (const cue of cues) el.append(cueElement(cue))
    el.addEventListener('pointerdown', (event) => hooks.startBackground(event))
    trackRows.append(el)
    const label = document.createElement('div')
    label.className = 'gutter-track'
    const name = document.createElement('span')
    name.textContent = 'Подписи'
    label.append(name)
    gutter.append(label)
  }
  if (state.drag?.type === 'move') {
    const main = rows.find((row) => row.track.id === 'main')
    paintMoveGhost(main?.items || [])
  }
  paintSnap()
  timelineScroll.scrollLeft = scrollLeft
  timelineScroll.scrollTop = scrollTop
  syncRuler()
  paintPlayhead()
  paintTimecode()
  hooks.paintCanvas()
  renderAddTrack()
  zoomInput.value = String(state.zoom)
}

function renderRuler(width) {
  ruler.replaceChildren()
  const step = rulerStep(state.zoom)
  const minorStep = step / 2
  const count = Math.ceil(width / state.zoom / minorStep)
  for (let i = 0; i <= count; i++) {
    const t = i * minorStep
    const tick = document.createElement('div')
    tick.className = i % 2 === 1 ? 'tick minor' : 'tick'
    tick.style.left = `${t * state.zoom}px`
    if (i % 2 === 0) {
      const label = document.createElement('span')
      label.textContent = formatRuler(t)
      tick.append(label)
    }
    ruler.append(tick)
  }
}

function rulerStep(zoom) {
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]
  for (const step of steps) if (step * zoom >= 90) return step
  return 600
}

function renderTrack(track, items, empty) {
  track.replaceChildren()
  if (empty) {
    const note = document.createElement('div')
    note.className = 'empty-track'
    note.textContent = track.dataset.track === 'main' ? 'Клипов пока нет' : 'Оверлей пуст'
    track.append(note)
  }
  for (const item of items) track.append(clipElement(item))
}

function clipElement(item) {
  const { clip } = item
  const media = mediaById(clip.mediaId)
  const found = clipById(clip.id)
  const el = document.createElement('div')
  el.className = 'clip'
  el.dataset.id = clip.id
  el.dataset.track = found?.track.id || ''
  el.style.left = `${item.left}px`
  el.style.width = `${Math.max(item.width, 2)}px`
  el.style.background = clipColor(clip.mediaId)
  const label = clip.name || media?.name || clip.id
  const range = `${round3(item.in).toFixed(3)}–${round3(item.out).toFixed(3)}`
  const fast = speedOf(clip) !== 1
  el.title = fast ? `${label} · ${range} · ${formatSpeed(clip)}` : `${label} · ${range}`
  const selected = state.selectedIds.has(clip.id)
  if (selected) el.classList.add('is-selected')
  if (clip.id === state.primaryId) el.classList.add('is-primary')
  el.setAttribute('role', 'button')
  el.setAttribute('aria-pressed', selected ? 'true' : 'false')

  const body = document.createElement('div')
  body.className = 'clip-body'
  const name = document.createElement('div')
  name.className = 'clip-name'
  name.textContent = label
  const meta = document.createElement('div')
  meta.className = 'clip-meta'
  meta.textContent = formatTime(clipLength({ in: item.in, out: item.out, speed: clip.speed }))
  if (speedOf(clip) !== 1) {
    const badge = document.createElement('span')
    badge.className = 'clip-speed'
    badge.textContent = formatSpeed(clip)
    meta.append(badge)
  }
  body.append(name, meta)

  const trimIn = document.createElement('div')
  trimIn.className = 'trim trim-in'
  trimIn.title = 'Подрезка начала'
  const trimOut = document.createElement('div')
  trimOut.className = 'trim trim-out'
  trimOut.title = 'Подрезка конца'
  trimIn.addEventListener('pointerdown', (event) => hooks.startTrim(event, clip, 'in'))
  trimOut.addEventListener('pointerdown', (event) => hooks.startTrim(event, clip, 'out'))
  el.addEventListener('pointerdown', (event) => hooks.onClipPointerDown(event, clip, el))
  el.append(trimIn, body, trimOut)
  return el
}

function cueElement(cue) {
  const { start, end } = cueRange(cue)
  const el = document.createElement('div')
  el.className = 'clip cue'
  el.dataset.cue = cue.id
  el.style.left = `${start * state.zoom}px`
  el.style.width = `${Math.max((end - start) * state.zoom, 2)}px`
  const text = cue.text.replace(/\s+/g, ' ')
  el.title = `${text} · ${round3(start).toFixed(3)}–${round3(end).toFixed(3)}`
  if (cue.id === state.textId) el.classList.add('is-selected')
  el.setAttribute('role', 'button')
  el.setAttribute('aria-pressed', cue.id === state.textId ? 'true' : 'false')
  const body = document.createElement('div')
  body.className = 'clip-body'
  const name = document.createElement('div')
  name.className = 'clip-name'
  name.textContent = text
  const meta = document.createElement('div')
  meta.className = 'clip-meta'
  meta.textContent = formatTime(end - start)
  body.append(name, meta)
  const trimIn = document.createElement('div')
  trimIn.className = 'trim trim-in'
  trimIn.title = 'Начало подписи'
  const trimOut = document.createElement('div')
  trimOut.className = 'trim trim-out'
  trimOut.title = 'Конец подписи'
  trimIn.addEventListener('pointerdown', (event) => hooks.startCueDrag(event, cue, 'in'))
  trimOut.addEventListener('pointerdown', (event) => hooks.startCueDrag(event, cue, 'out'))
  el.addEventListener('pointerdown', (event) => hooks.startCueDrag(event, cue, 'move'))
  el.append(trimIn, body, trimOut)
  return el
}

function paintMoveGhost(items) {
  const track = trackRows.querySelector('[data-track="main"]')
  if (!track) return
  const marker = document.createElement('div')
  marker.className = 'drop-marker'
  marker.style.left = `${markerX(state.drag.dropIndex ?? items.length, items)}px`
  track.append(marker)
  const clip = mainClips().find((item) => item.id === state.drag.id)
  const media = clip ? mediaById(clip.mediaId) : null
  const ghost = document.createElement('div')
  ghost.className = 'clip-ghost'
  ghost.style.background = clipColor(media?.id || state.drag.id)
  ghost.style.width = `${state.drag.width}px`
  ghost.style.left = `${contentX(state.drag.pointerX) - state.drag.offsetX}px`
  ghost.textContent = clip?.name || media?.name || ''
  track.append(ghost)
}

function paintSnap() {
  const line = $('snap-line')
  const t = state.drag?.snapTime
  if (t == null || !state.drag) {
    line.hidden = true
    return
  }
  line.hidden = false
  line.style.left = `${t * state.zoom}px`
}

function markerX(index, items) {
  if (!items.length) return 0
  if (index < items.length) return items[index].left
  const last = items[items.length - 1]
  return last.left + last.width
}

export function dropIndexFromPointer(clientX, items) {
  const x = contentX(clientX)
  for (let i = 0; i < items.length; i++) {
    const mid = items[i].left + items[i].width / 2
    if (x < mid) return i
  }
  return items.length
}

export function paintSelection() {
  for (const el of timelineInner.querySelectorAll('.clip')) {
    const on = state.selectedIds.has(el.dataset.id)
    el.classList.toggle('is-selected', on)
    el.classList.toggle('is-primary', el.dataset.id === state.primaryId)
    el.setAttribute('aria-pressed', on ? 'true' : 'false')
  }
}

function setZoom(next, anchorClientX) {
  const zoom = clamp(next, ZOOM_MIN, ZOOM_MAX)
  state.zoomExact = zoom
  const rounded = Math.round(zoom)
  if (rounded === state.zoom) return
  const rect = timelineScroll.getBoundingClientRect()
  const anchor = anchorClientX == null ? rect.left + 80 : anchorClientX
  const time = anchorClientX == null ? state.playhead : timeFromClientX(anchorClientX)
  state.zoom = rounded
  renderTimeline()
  timelineScroll.scrollLeft = time * state.zoom - (anchor - rect.left)
}

export function paintPlayhead() {
  playhead.style.left = `${state.playhead * state.zoom - timelineScroll.scrollLeft}px`
}

export function paintTimecode() {
  timecodeEl.textContent = formatTime(state.playhead)
  durationEl.textContent = formatTime(timelineSpan())
}

export function bindTimeline() {
  zoomInput.addEventListener('input', () => setZoom(Number(zoomInput.value), null))
  $('add-overlay-track').addEventListener('click', () => {
    void postOp('addOverlayTrack')
      .then((id) => {
        if (id) setStatus(`Дорожка ${trackLabel(id)}`)
      })
      .catch(() => {})
  })
  timelineScroll.addEventListener('scroll', () => {
    syncRuler()
    paintPlayhead()
  })
  timelineScroll.addEventListener(
    'wheel',
    (event) => {
      if (event.shiftKey) {
        timelineScroll.scrollLeft += event.deltaY
        event.preventDefault()
        return
      }
      const overflows = timelineScroll.scrollHeight > timelineScroll.clientHeight + 1
      if (!event.ctrlKey && !event.metaKey && overflows && Math.abs(event.deltaY) >= Math.abs(event.deltaX))
        return
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
      event.preventDefault()
      setZoom(state.zoomExact * Math.exp(-event.deltaY * 0.0012), event.clientX)
    },
    { passive: false },
  )
  $('ruler-viewport').addEventListener(
    'wheel',
    (event) => {
      event.preventDefault()
      if (event.shiftKey) {
        timelineScroll.scrollLeft += event.deltaY
        return
      }
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        timelineScroll.scrollLeft += event.deltaX
        return
      }
      setZoom(state.zoomExact * Math.exp(-event.deltaY * 0.0012), event.clientX)
    },
    { passive: false },
  )
  timelineInner.addEventListener('pointerdown', (event) => {
    if (event.target !== timelineInner) return
    hooks.startBackground(event)
  })
  window.addEventListener('resize', () => {
    state.captionKey = ''
    if (!state.drag && !state.renaming) renderTimeline()
  })
}
