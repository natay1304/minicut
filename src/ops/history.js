import { AsyncLocalStorage } from 'node:async_hooks'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { log } from '../logger.js'
import { OpError, bindCommit, emptyProject, hasPathChars, normalizeProject } from './project.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const dataDir = process.env.MINICUT_DATA ? path.resolve(process.env.MINICUT_DATA) : path.join(root, 'data')
const projectFile = path.join(dataDir, 'project.json')
const projectsDir = path.join(dataDir, 'projects')
const currentFile = path.join(dataDir, 'current.txt')
const tabsFile = path.join(dataDir, 'tabs.json')
const previewsDir = path.join(dataDir, 'previews')
const HISTORY_LIMIT = 100

const listeners = new Map()

export function on(event, fn) {
  let set = listeners.get(event)
  if (!set) {
    set = new Set()
    listeners.set(event, set)
  }
  set.add(fn)
  return () => set.delete(fn)
}

export function emit(event, data) {
  for (const fn of listeners.get(event) ?? []) fn(data)
}

function clone(value) {
  if (value === undefined) return undefined
  return JSON.parse(JSON.stringify(value))
}

function atomicWrite(file, data) {
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`)
  renameSync(tmp, file)
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (err) {
    if (err instanceof OpError) throw err
    throw new Error(`Не удалось прочитать ${file}`)
  }
}

function projectPath(name) {
  return path.join(projectsDir, `${name}.json`)
}

function safeName(name) {
  if (typeof name !== 'string') throw new OpError('Не указано имя проекта')
  const trimmed = name.trim()
  if (!trimmed || trimmed.length > 80 || trimmed === '.' || trimmed === '..' || hasPathChars(trimmed)) {
    throw new OpError('Некорректное имя проекта')
  }
  return trimmed
}

function readCurrentName() {
  if (!existsSync(currentFile)) return null
  let text
  try {
    text = readFileSync(currentFile, 'utf8').trim()
  } catch {
    return null
  }
  if (!text || text.length > 80 || hasPathChars(text)) return null
  return text
}

// Открытые проекты (вкладки). Каждый живёт со своей историей; сервер по умолчанию работает с active.
// Конкретный проект выбирается через runIn(name, fn): так параллельные запросы не мешают друг другу.
const docs = new Map()
const scope = new AsyncLocalStorage()
let tabs = []
let activeName = null

function readTabsFile() {
  try {
    const raw = JSON.parse(readFileSync(tabsFile, 'utf8'))
    return Array.isArray(raw?.open) ? raw.open.filter((name) => typeof name === 'string') : []
  } catch {
    return []
  }
}

function saveTabs() {
  try {
    mkdirSync(dataDir, { recursive: true })
    atomicWrite(tabsFile, { open: tabs })
    const tmp = `${currentFile}.tmp`
    writeFileSync(tmp, `${activeName}\n`)
    renameSync(tmp, currentFile)
  } catch (err) {
    log.error(`Не удалось сохранить вкладки: ${err.message}`)
  }
}

function loadDoc(name) {
  const file = projectPath(name)
  if (!existsSync(file)) throw new OpError(`Проект не найден: ${name}`, 404)
  let project
  try {
    project = normalizeProject(readJson(file), name)
  } catch (err) {
    throw new OpError(err.message)
  }
  project.name = name
  return { project, undo: [], redo: [] }
}

function ensureDoc(name) {
  let doc = docs.get(name)
  if (!doc) {
    doc = loadDoc(name)
    docs.set(name, doc)
  }
  if (!tabs.includes(name)) {
    tabs.push(name)
    saveTabs()
    emit('tabs', tabsInfo())
  }
  return doc
}

function initTabs() {
  const wanted = readTabsFile()
  const current = readCurrentName()
  if (current && !wanted.includes(current)) wanted.push(current)
  for (const name of wanted) {
    if (tabs.includes(name) || !existsSync(projectPath(name))) continue
    try {
      docs.set(name, loadDoc(name))
      tabs.push(name)
    } catch (err) {
      log.error(`Проект ${name} пропущен: ${err.message}`)
    }
  }
  if (!tabs.length) {
    if (existsSync(projectFile)) {
      const legacy = normalizeProject(readJson(projectFile), 'default')
      docs.set(legacy.name, { project: legacy, undo: [], redo: [] })
      tabs.push(legacy.name)
    } else {
      docs.set('untitled', { project: emptyProject('untitled'), undo: [], redo: [] })
      tabs.push('untitled')
    }
  }
  activeName = current && tabs.includes(current) ? current : tabs[0]
}

try {
  initTabs()
} catch (err) {
  log.error(err.message)
  process.exit(1)
}

export function tabsInfo() {
  return { open: tabs.slice(), active: activeName }
}

export function activeProject() {
  return activeName
}

export function currentName() {
  return scope.getStore() ?? activeName
}

function doc() {
  const found = docs.get(currentName())
  if (!found) throw new OpError('Проект не открыт', 404)
  return found
}

/** Выполняет fn в контексте проекта name (открывает его, если он ещё не открыт). */
export function runIn(name, fn) {
  const safe = safeName(name)
  ensureDoc(safe)
  return scope.run(safe, fn)
}

/** Проверяет, что проект name можно открыть. Запросы без имени работают с активным проектом. */
export function requireProject(name) {
  const safe = safeName(name)
  if (!docs.has(safe) && !existsSync(projectPath(safe))) throw new OpError(`Проект не найден: ${safe}`, 404)
  return safe
}

function persist(next) {
  mkdirSync(projectsDir, { recursive: true })
  atomicWrite(projectPath(next.name), next)
}

export function commit(mutator) {
  const d = doc()
  const next = clone(d.project)
  const result = mutator(next)
  d.undo.push(clone(d.project))
  if (d.undo.length > HISTORY_LIMIT) d.undo.shift()
  d.redo = []
  d.project = next
  persist(d.project)
  emit('project', clone(d.project))
  return clone(result)
}

function publish(d, next) {
  d.project = next
  persist(d.project)
  const snapshot = clone(d.project)
  emit('project', snapshot)
  return snapshot
}

bindCommit(commit)

export function dataRoot() {
  return dataDir
}

export function getProject() {
  return clone(doc().project)
}

/** Файл превью своего проекта: у каждого проекта оно отдельное. */
export function previewFile(name = currentName()) {
  return path.join(previewsDir, `${safeName(name)}.mp4`)
}

export function undo() {
  const d = doc()
  if (!d.undo.length) throw new OpError('Нечего отменять')
  d.redo.push(clone(d.project))
  if (d.redo.length > HISTORY_LIMIT) d.redo.shift()
  return publish(d, d.undo.pop())
}

export function redo() {
  const d = doc()
  if (!d.redo.length) throw new OpError('Нечего повторять')
  d.undo.push(clone(d.project))
  if (d.undo.length > HISTORY_LIMIT) d.undo.shift()
  return publish(d, d.redo.pop())
}

export function listProjects() {
  if (!existsSync(projectsDir)) return []
  return readdirSync(projectsDir)
    .filter((name) => name.endsWith('.json') && !name.startsWith('.'))
    .map((name) => name.slice(0, -'.json'.length))
    .sort((a, b) => a.localeCompare(b))
}

function activate(name) {
  if (activeName === name) return
  activeName = name
  saveTabs()
  emit('tabs', tabsInfo())
}

/**
 * Новый проект открывается отдельной вкладкой. activate: false оставляет пользователя
 * на его вкладке (так работает нейросеть, пока он смотрит другой проект).
 */
export function newProject(name, options = {}) {
  const safe = safeName(name)
  if (existsSync(projectPath(safe)) || docs.has(safe)) throw new OpError(`Проект уже существует: ${safe}`)
  const created = { project: emptyProject(safe), undo: [], redo: [] }
  docs.set(safe, created)
  tabs.push(safe)
  persist(created.project)
  if (options.activate === false) {
    saveTabs()
    emit('tabs', tabsInfo())
  } else {
    activeName = safe
    saveTabs()
    emit('tabs', tabsInfo())
  }
  emit('project', clone(created.project))
  return { name: safe }
}

/** Открывает сохранённый проект вкладкой (если он уже открыт, ничего не пересоздаёт). */
export function loadProject(name, options = {}) {
  const safe = safeName(name)
  ensureDoc(safe)
  if (options.activate !== false) activate(safe)
  emit('project', clone(docs.get(safe).project))
  return { name: safe }
}

/** Закрывает вкладку. Файл проекта остаётся на диске. Возвращает вкладку, которая откроется вместо неё. */
export function closeProject(name) {
  const safe = safeName(name)
  const index = tabs.indexOf(safe)
  if (index === -1) throw new OpError(`Проект не открыт: ${safe}`, 404)
  tabs.splice(index, 1)
  docs.delete(safe)
  if (!tabs.length) {
    const fresh = existsSync(projectPath('untitled')) ? 'untitled' : null
    if (fresh) ensureDoc(fresh)
    else {
      docs.set('untitled', { project: emptyProject('untitled'), undo: [], redo: [] })
      tabs.push('untitled')
    }
  }
  if (activeName === safe) activeName = tabs[Math.min(index, tabs.length - 1)]
  saveTabs()
  emit('tabs', tabsInfo())
  return { closed: safe, name: activeName }
}

/** Сохранить как: проект копируется под новым именем и занимает его вкладку. Старый файл остаётся. */
export function saveProjectAs(name) {
  const safe = safeName(name)
  const old = currentName()
  if (safe === old) {
    persist(doc().project)
    return { name: safe }
  }
  if (docs.has(safe)) throw new OpError(`Проект уже открыт: ${safe}`)
  const d = doc()
  const result = commit((draft) => {
    draft.name = safe
    return { name: safe }
  })
  // commit записал файл под новым именем в d.project; переносим запись и вкладку
  d.undo = []
  d.redo = []
  docs.delete(old)
  docs.set(safe, d)
  tabs[tabs.indexOf(old)] = safe
  if (activeName === old) activeName = safe
  saveTabs()
  emit('tabs', tabsInfo())
  return result
}
