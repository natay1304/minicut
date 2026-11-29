import { postOp, request, setStatus } from './api.js'
import { hooks } from './hooks.js'
import { clearPlayers } from './preview-players.js'
import { pausePlayback } from './playback.js'
import { $, state, timelineScroll } from './state.js'

const MAX_NAME = 80

function saveView() {
  const name = state.project.name
  if (!name) return
  state.tabView.set(name, {
    playhead: state.playhead,
    selectedIds: [...state.selectedIds],
    primaryId: state.primaryId,
    textId: state.textId,
    scrollLeft: timelineScroll.scrollLeft,
  })
}

function restoreView(name) {
  const view = state.tabView.get(name)
  state.playhead = view?.playhead ?? 0
  state.selectedIds = new Set(view?.selectedIds ?? [])
  state.primaryId = view?.primaryId ?? null
  state.textId = view?.textId ?? null
  state.previewPatch = null
  state.previewStyle = null
  state.captionKey = ''
  return view
}

/** Проект, пришедший не для открытой вкладки: запоминаем и отмечаем точкой, если он изменился. */
export function cacheProject(project) {
  const name = project?.name
  if (!name) return
  const before = state.tabCache.get(name)
  state.tabCache.set(name, project)
  if (before && JSON.stringify(before) !== JSON.stringify(project)) state.tabDirty.add(name)
  renderTabs()
}

export function setTabs(info) {
  if (!info || !Array.isArray(info.open)) return
  state.tabs = info.open
  for (const name of [...state.tabCache.keys()]) if (!info.open.includes(name)) state.tabCache.delete(name)
  for (const name of [...state.tabView.keys()]) if (!info.open.includes(name)) state.tabView.delete(name)
  for (const name of [...state.tabDirty]) if (!info.open.includes(name)) state.tabDirty.delete(name)
  const viewed = state.project.name
  if (viewed && !info.open.includes(viewed) && info.active) void switchTab(info.active)
  renderTabs()
}

export async function switchTab(name) {
  if (!name || name === state.project.name) return
  if (state.drag || state.renaming) return
  let project = state.tabCache.get(name)
  try {
    if (!project) project = await request('GET', '/api/project', undefined, name)
  } catch (err) {
    setStatus(err.message, true)
    return
  }
  pausePlayback()
  saveView()
  if (state.project.name) state.tabCache.set(state.project.name, state.project)
  state.tabDirty.delete(name)
  state.tabCache.delete(name)
  state.pendingProject = null
  const view = restoreView(name)
  clearPlayers()
  hooks.applyProject(project, { force: true, keepView: true })
  requestAnimationFrame(() => {
    timelineScroll.scrollLeft = view?.scrollLeft ?? 0
  })
  renderTabs()
  void postOp('loadProject', { name }).catch(() => {})
}

/** Открыть сохранённый проект отдельной вкладкой и перейти на неё. */
export async function openTab(name) {
  if (state.tabs.includes(name)) {
    await switchTab(name)
    return
  }
  await postOp('loadProject', { name })
  await switchTab(name)
}

export async function createTab(name) {
  await postOp('newProject', { name })
  await switchTab(name)
}

export async function closeTab(name) {
  const wasViewed = name === state.project.name
  try {
    const result = await postOp('closeProject', { name })
    if (wasViewed && result?.name) await switchTab(result.name)
  } catch {
    /* статус уже показан */
  }
}

function tabElement(name) {
  const active = name === state.project.name
  const tab = document.createElement('div')
  tab.className = 'tab'
  tab.setAttribute('role', 'tab')
  tab.setAttribute('aria-selected', String(active))
  tab.dataset.name = name
  if (active) tab.classList.add('is-active')
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'tab-name'
  button.textContent = name.length > MAX_NAME ? name.slice(0, MAX_NAME) : name
  button.title = name
  button.addEventListener('click', () => void switchTab(name))
  tab.append(button)
  if (state.tabDirty.has(name) && !active) {
    const dot = document.createElement('i')
    dot.className = 'tab-dot'
    dot.title = 'Проект изменился'
    tab.append(dot)
  }
  const close = document.createElement('button')
  close.type = 'button'
  close.className = 'tab-close'
  close.setAttribute('aria-label', `Закрыть «${name}»`)
  close.textContent = '×'
  close.addEventListener('click', (event) => {
    event.stopPropagation()
    void closeTab(name)
  })
  tab.append(close)
  tab.addEventListener('auxclick', (event) => {
    if (event.button === 1) void closeTab(name)
  })
  return tab
}

export function renderTabs() {
  const list = $('tab-list')
  if (!list) return
  const names = state.tabs.length ? state.tabs : state.project.name ? [state.project.name] : []
  list.replaceChildren(...names.map(tabElement))
  list.querySelector('.is-active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

/** Alt+1…9 — вкладка по номеру, Alt+[ и Alt+] — соседняя. */
export function tabShortcut(event) {
  if (!event.altKey || event.metaKey || event.ctrlKey) return false
  const names = state.tabs
  const index = names.indexOf(state.project.name)
  let target = null
  const digit = /^Digit([1-9])$/.exec(event.code)
  if (digit) target = names[Number(digit[1]) - 1]
  else if (event.code === 'BracketLeft') target = names[(index - 1 + names.length) % names.length]
  else if (event.code === 'BracketRight') target = names[(index + 1) % names.length]
  else return false
  event.preventDefault()
  if (target) void switchTab(target)
  return true
}

export function bindTabs() {
  hooks.setTabs = setTabs
  hooks.cacheProject = cacheProject
}
