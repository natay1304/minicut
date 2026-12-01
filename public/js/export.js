import { postOp, request, setStatus } from './api.js'
import { canvasInfo, mainDuration } from './project-model.js'
import { $, progressBar, progressEl, progressLabel, state } from './state.js'
import { clamp, formatTime } from './util.js'

function updateRenderButtons() {
  const busy = state.rendering
  $('quick-preview').disabled = busy
  $('open-export').disabled = busy
  $('export-btn').disabled = busy
  $('export-preview').disabled = busy
  $('export-cancel').disabled = !busy
  $('cancel-render').hidden = !busy
}

// Рендер идёт у каждого проекта отдельно: вкладки переключаются свободно, кнопки и прогресс следуют за активной.
const renders = new Map()
const logs = new Map() // project -> строки журнала (остаются после конца экспорта)
let renderCounter = 0

function activeName() {
  return state.project?.name || ''
}

export function syncRenderUi() {
  const job = renders.get(activeName())
  state.rendering = Boolean(job)
  updateRenderButtons()
  if (job) showProgress(job.progress || { ratio: 0, pct: 0 })
  else hideProgress()
  paintLog()
}

function paintLog() {
  const box = $('export-log')
  const lines = logs.get(activeName()) || []
  box.hidden = !lines.length
  box.textContent = lines.join('\n')
  box.scrollTop = box.scrollHeight
}

function addLog(name, line) {
  const lines = logs.get(name) || []
  lines.push(line)
  if (lines.length > 300) lines.shift()
  logs.set(name, lines)
  if (name === activeName()) paintLog()
}

export function onRenderLog(info) {
  if (info?.project && info.line) addLog(info.project, info.line)
}

export function onRenderProgress(info) {
  const job = renders.get(info.project)
  if (!job) return
  job.progress = info
  if (info.project === activeName()) showProgress(info)
}

function beginRender(name) {
  clearTimeout(state.hideProgressTimer)
  renderCounter += 1
  logs.set(name, [])
  renders.set(name, { gen: renderCounter, progress: null })
  syncRenderUi()
  return renderCounter
}

function isCurrent(name, gen) {
  return renders.get(name)?.gen === gen
}

function endRender(name, gen) {
  if (!isCurrent(name, gen)) return
  renders.delete(name)
  syncRenderUi()
}

export function showProgress(info = {}) {
  clearTimeout(state.hideProgressTimer)
  const ratio = Number.isFinite(Number(info.ratio))
    ? clamp(Number(info.ratio), 0, 1)
    : clamp((Number(info.pct) || 0) / 100, 0, 1)
  const pct = Number.isFinite(Number(info.pct)) ? Number(info.pct) : Math.round(ratio * 1000) / 10
  const bits = [`${pct}%`]
  if (Number.isFinite(Number(info.fps)) && Number(info.fps) > 0) bits.push(`${info.fps} fps`)
  if (Number.isFinite(Number(info.eta)) && Number(info.eta) > 0) bits.push(`ещё ${formatTime(info.eta)}`)
  let label = bits.join(' · ')
  if (ratio >= 1) label = `${label} · готово`
  progressEl.hidden = false
  progressLabel.hidden = false
  progressBar.style.width = `${(ratio * 100).toFixed(1)}%`
  progressLabel.textContent = label
  const box = $('export-progress')
  box.hidden = false
  $('export-progress-bar').style.width = `${(ratio * 100).toFixed(1)}%`
  $('export-progress-label').textContent = label
  if (ratio >= 1) {
    state.hideProgressTimer = setTimeout(() => {
      if (!state.rendering) hideProgress()
    }, 3500)
  }
}

function hideProgress() {
  clearTimeout(state.hideProgressTimer)
  progressEl.hidden = true
  progressLabel.hidden = true
  $('export-progress').hidden = true
  $('export-progress-label').textContent = ''
}

function openExport() {
  const canvas = canvasInfo()
  $('export-width').value = canvas.width
  $('export-height').value = canvas.height
  $('export-fps').value = canvas.fps
  if (!$('export-path').value.trim()) {
    let dir = ''
    try {
      dir = localStorage.getItem(DIR_KEY) || ''
    } catch {
      /* хранилище недоступно */
    }
    const name =
      String(state.project?.name || 'ролик')
        .replace(/[\\/:*?"<>|]+/g, '-')
        .trim() || 'ролик'
    if (dir) $('export-path').value = `${dir}${dir.endsWith('/') || dir.endsWith('\\') ? '' : '/'}${name}.mp4`
  }
  $('export-done').hidden = true
  if (!renders.has(activeName())) $('export-progress-label').textContent = ''
  paintLog()
  if (!$('export-dialog').open) $('export-dialog').showModal()
}

function fileSize(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return ''
  return n >= 1048576 ? `${(n / 1048576).toFixed(1)} МБ` : `${Math.round(n / 1024)} КБ`
}

function showDone(result) {
  const bits = [`проект «${result.project}»`, `длительность ${formatTime(result.duration)}`]
  const size = fileSize(result.bytes)
  if (size) bits.push(size)
  if (Number.isFinite(Number(result.seconds))) bits.push(`рендер ${result.seconds} с`)
  $('export-done-info').textContent = bits.join(' · ')
  $('export-done-path').textContent = result.output || ''
  $('export-done').hidden = false
  const dialog = $('export-dialog')
  if (!dialog.open) dialog.showModal()
}

async function runExport(body) {
  const name = activeName()
  if (renders.has(name)) return
  $('export-done').hidden = true
  // модальное окно блокирует страницу, а экспорт идёт долго: закрываем его, прогресс виден в основной полосе
  if ($('export-dialog').open) $('export-dialog').close()
  const gen = beginRender(name)
  setStatus(`Экспорт «${name}»…`)
  showProgress({ ratio: 0, pct: 0, time: 0, total: mainDuration(), output: body.output })
  try {
    const result = await request('POST', '/api/render', body, name)
    if (!isCurrent(name, gen)) return
    const done = {
      ratio: 1,
      pct: 100,
      eta: 0,
      time: result.duration,
      total: result.duration,
      output: result.output,
    }
    const job = renders.get(name)
    if (job) job.progress = done
    if (name === activeName()) showProgress(done)
    setStatus(result.output ? `Экспорт «${name}» готов: ${result.output}` : `Экспорт «${name}» готов`)
    showDone({ ...result, project: name })
  } catch (err) {
    if (!isCurrent(name, gen)) return
    if (/отмен/.test(err.message)) setStatus(`Рендер «${name}» отменён`)
    else {
      endRender(name, gen)
      setStatus(`«${name}»: ${err.message}`, true)
      addLog(name, `Ошибка: ${err.message}`)
      $('export-progress-label').textContent = err.message
      if (name === activeName() && !$('export-dialog').open) $('export-dialog').showModal()
    }
  } finally {
    endRender(name, gen)
  }
}

async function runPreview() {
  const name = activeName()
  if (renders.has(name)) return
  const gen = beginRender(name)
  setStatus(`Собираю предпросмотр «${name}»…`)
  showProgress({ ratio: 0, pct: 0, time: 0, total: mainDuration() })
  try {
    await request('POST', '/api/preview', undefined, name)
    if (!isCurrent(name, gen)) return
    setStatus(`Предпросмотр «${name}» готов`)
    if (name === activeName()) {
      showProgress({ ratio: 1, pct: 100, eta: 0, time: mainDuration(), total: mainDuration() })
      openProxy()
    }
  } catch (err) {
    if (!isCurrent(name, gen)) return
    if (/отмен/.test(err.message)) setStatus(`Рендер «${name}» отменён`)
    else setStatus(`«${name}»: ${err.message}`, true)
  } finally {
    endRender(name, gen)
  }
}

function openProxy() {
  const video = $('proxy-video')
  video.src = `/preview.mp4?project=${encodeURIComponent(state.project.name)}&t=${Date.now()}`
  const dialog = $('preview-dialog')
  if (!dialog.open) dialog.showModal()
  video.play().catch(() => {})
}

export async function cancelRender() {
  const name = activeName()
  if (!renders.has(name)) return
  try {
    await request('POST', '/api/render/cancel', undefined, name)
  } catch (err) {
    if (!/не выполняется/.test(err.message)) setStatus(err.message, true)
  }
}

export async function removeSilence() {
  const noiseDb = Number($('silence-db').value)
  const minDur = Number($('silence-dur').value)
  if (!Number.isFinite(noiseDb) || !Number.isFinite(minDur) || !(minDur > 0)) {
    setStatus('Проверьте порог и минимальную длительность', true)
    return
  }
  const button = $('silence-btn')
  button.disabled = true
  setStatus('Убираю паузы…')
  try {
    await postOp('removeSilence', { noiseDb, minDur })
    setStatus('Паузы убраны')
  } catch {
    /* статус уже показан */
  } finally {
    button.disabled = false
  }
}

const DIR_KEY = 'minicut-export-dir'
let suggestions = []
let activeIndex = -1
let suggestTimer = 0
let suggestSeq = 0

function closeSuggest() {
  $('export-suggest').hidden = true
  $('export-path').setAttribute('aria-expanded', 'false')
  suggestions = []
  activeIndex = -1
}

function highlight(index) {
  activeIndex = index
  const items = $('export-suggest').children
  for (let i = 0; i < items.length; i++) {
    items[i].classList.toggle('is-active', i === index)
    items[i].setAttribute('aria-selected', String(i === index))
  }
  if (items[index]) items[index].scrollIntoView({ block: 'nearest' })
}

function pick(item) {
  const input = $('export-path')
  input.value = item.path
  input.focus()
  if (item.kind === 'dir') void showSuggest()
  else closeSuggest()
}

async function showSuggest() {
  const seq = ++suggestSeq
  let items = []
  try {
    const data = await request('GET', `/api/complete?path=${encodeURIComponent($('export-path').value)}`)
    items = data.items || []
  } catch {
    items = []
  }
  if (seq !== suggestSeq) return
  suggestions = items
  const list = $('export-suggest')
  list.replaceChildren()
  if (!items.length) return closeSuggest()
  items.forEach((item, i) => {
    const li = document.createElement('li')
    li.setAttribute('role', 'option')
    li.className = `combo-item is-${item.kind}`
    li.textContent = item.kind === 'dir' ? `${item.name}/` : item.name
    li.addEventListener('mousedown', (event) => {
      event.preventDefault()
      pick(item)
    })
    li.addEventListener('mousemove', () => highlight(i))
    list.append(li)
  })
  list.hidden = false
  $('export-path').setAttribute('aria-expanded', 'true')
  highlight(-1)
}

function bindExportPath() {
  const input = $('export-path')
  input.addEventListener('input', () => {
    clearTimeout(suggestTimer)
    suggestTimer = setTimeout(() => void showSuggest(), 120)
  })
  input.addEventListener('focus', () => void showSuggest())
  input.addEventListener('blur', closeSuggest)
  input.addEventListener('keydown', (event) => {
    const open = !$('export-suggest').hidden && suggestions.length
    if (event.key === 'ArrowDown' && open) {
      event.preventDefault()
      highlight((activeIndex + 1) % suggestions.length)
    } else if (event.key === 'ArrowUp' && open) {
      event.preventDefault()
      highlight((activeIndex - 1 + suggestions.length) % suggestions.length)
    } else if (
      (event.key === 'Tab' || event.key === 'Enter') &&
      open &&
      (activeIndex >= 0 || event.key === 'Tab')
    ) {
      event.preventDefault()
      pick(suggestions[Math.max(activeIndex, 0)])
    } else if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      closeSuggest()
    }
  })
}

export function bindExport() {
  bindExportPath()
  $('silence-form').addEventListener('submit', (event) => {
    event.preventDefault()
    void removeSilence()
  })
  $('open-export').addEventListener('click', openExport)
  $('quick-preview').addEventListener('click', () => {
    void runPreview()
  })
  $('cancel-render').addEventListener('click', () => {
    void cancelRender()
  })
  $('export-form').addEventListener('submit', (event) => {
    event.preventDefault()
    const output = $('export-path').value.trim()
    if (!output) {
      setStatus('Укажите путь для экспорта', true)
      $('export-progress-label').textContent = 'Укажите путь к файлу, например /Users/имя/Movies/ролик.mp4'
      $('export-path').focus()
      return
    }
    try {
      localStorage.setItem(DIR_KEY, output.replace(/[\\/][^\\/]*$/, ''))
    } catch {
      /* папка просто не запомнится */
    }
    const width = Number($('export-width').value)
    const height = Number($('export-height').value)
    const fps = Number($('export-fps').value)
    const crf = Number($('export-crf').value)
    if (![width, height, fps, crf].every(Number.isFinite)) {
      setStatus('Проверьте параметры экспорта', true)
      $('export-progress-label').textContent = 'Проверьте ширину, высоту, кадры в секунду и CRF'
      return
    }
    void runExport({
      output,
      width,
      height,
      fps,
      crf,
      loudnorm: $('export-loudnorm').checked,
    })
  })
  $('export-close').addEventListener('click', () => $('export-dialog').close())
  $('export-cancel').addEventListener('click', () => {
    void cancelRender()
  })
  $('export-preview').addEventListener('click', () => {
    void runPreview()
  })
  $('preview-close').addEventListener('click', () => $('preview-dialog').close())
  $('preview-dialog').addEventListener('close', () => {
    const video = $('proxy-video')
    video.pause()
    video.removeAttribute('src')
    try {
      video.load()
    } catch {
      /* уже пустой */
    }
  })
}
