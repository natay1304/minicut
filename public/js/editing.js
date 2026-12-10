import { postOp, setStatus } from './api.js'
import { clipLength } from './clip-time.js'
import { hooks } from './hooks.js'
import { clipById, freeTracks, mainDuration, overlayClips, primaryClip } from './project-model.js'
import { selectOnly } from './selection.js'
import { $, redoBtn, state, undoBtn } from './state.js'
import { paintSelection } from './timeline.js'
import { round3 } from './util.js'

function splitTarget() {
  const t = state.playhead
  const inside = (clip, start) => t > start + 0.0005 && t < start + clipLength(clip) - 0.0005
  const hits = []
  for (const track of freeTracks()) {
    for (const clip of track.clips) {
      if (inside(clip, clip.start || 0)) hits.push({ track, clip })
    }
  }
  const selected = hits.filter((hit) => state.selectedIds.has(hit.clip.id))
  if (selected.length) {
    const primary = selected.find((hit) => hit.clip.id === state.primaryId)
    return (primary || selected[selected.length - 1]).track.id
  }
  const total = mainDuration()
  const mainInside = t > 0.0005 && t < total - 0.0005
  const primary = clipById(state.primaryId)
  if (primary?.track.id === 'main' && mainInside && state.selectedIds.has(primary.clip.id)) return 'main'
  if (mainInside) return 'main'
  if (hits.length) return hits[hits.length - 1].track.id
  return 'main'
}

export async function splitAtPlayhead() {
  if (mainDuration() <= 0 && !overlayClips().length) {
    setStatus('Нет клипов', true)
    return
  }
  try {
    const parts = await postOp('splitAt', { t: round3(state.playhead), track: splitTarget() })
    const right = Array.isArray(parts) ? parts[1] : null
    if (right?.id) {
      selectOnly(right.id)
      paintSelection()
      hooks.fillClipForm()
    }
  } catch {
    /* статус уже показан */
  }
}

export async function removeSelected() {
  if (!state.selectedIds.size && state.textId) {
    try {
      await postOp('removeText', { id: state.textId })
    } catch {
      /* статус уже показан */
    }
    return
  }
  if (!state.selectedIds.size) {
    setStatus('Сначала выберите клип или подпись', true)
    return
  }
  try {
    await postOp('removeClips', { ids: [...state.selectedIds] })
  } catch {
    /* статус уже показан */
  }
}

export function bindEditing() {
  undoBtn.addEventListener('click', () => {
    void postOp('undo', {}).catch(() => {})
  })
  redoBtn.addEventListener('click', () => {
    void postOp('redo', {}).catch(() => {})
  })
  $('clip-extend').addEventListener('click', () => {
    const clip = primaryClip()
    const duration = Number($('extend-to').value)
    if (!clip) return
    if (!Number.isFinite(duration) || !(duration > clip.out - clip.in)) {
      setStatus(`Укажите длину больше текущей (${round3(clip.out - clip.in)} с)`, true)
      return
    }
    setStatus('Удлиняю клип…')
    void postOp('extendClip', { clipId: clip.id, duration })
      .then(() => {
        $('extend-to').value = ''
        setStatus('Клип удлинён')
      })
      .catch(() => {})
  })
  $('clip-delete').addEventListener('click', () => {
    void removeSelected()
  })
  $('speed-form').addEventListener('submit', (event) => {
    event.preventDefault()
    const input = $('speed-factor')
    const target = Number(input.value)
    const base = Number(input.dataset.base)
    if (!Number.isFinite(target) || !(target > 0)) {
      setStatus('Скорость должна быть больше нуля', true)
      return
    }
    if (!base) {
      setStatus(
        'У клипов разные скорости: сначала выровняйте их или задайте скорость клипа в инспекторе',
        true,
      )
      return
    }
    // Скорости у всех одинаковые, поэтому общий множитель = заданная / текущая.
    const factor = round3(target / base)
    if (factor === 1) {
      setStatus('Такая скорость уже стоит')
      return
    }
    void postOp('scaleSpeed', { factor })
      .then(() => setStatus(`Скорость всех клипов: ×${round3(target)}`))
      .catch(() => {})
  })
}
